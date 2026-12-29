// Адмінпанель: вхід за паролем (ADMIN_PASSWORD у Render), замовлення та аналітика.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const store = require('./store');
const pay = require('./pay');

const CATALOG = JSON.parse(fs.readFileSync(path.join(__dirname, 'catalog.json'), 'utf8'));
const STATUSES = ['new', 'accepted', 'shipped', 'done', 'rejected'];
const SOLD = new Set(['accepted', 'shipped', 'done']);
const PASS = process.env.ADMIN_PASSWORD || '';
const enabled = PASS.length >= 8;
const KEY = crypto.createHash('sha256').update('session|' + PASS + '|' + (process.env.DATABASE_URL || '')).digest();
const fails = new Map();

const str = (v, n = 200) => String(v ?? '').trim().slice(0, n);
const ipOf = (req) => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',').pop().trim();

function send(res, code, data, headers = {}) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(JSON.stringify(data));
}

function body(req, limit = 40000) {
  return new Promise((resolve, reject) => {
    let s = '';
    req.on('data', (d) => { s += d; if (s.length > limit) { req.destroy(); reject(new Error('big')); } });
    req.on('end', () => { try { resolve(JSON.parse(s)); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

// Змінені ціни (артикул → [нова, стара]) тримаються в пам'яті, щоб не питати базу на кожну сторінку
let cache = null;
const prices = () => cache || (cache = store.prices().catch((e) => { cache = null; throw e; }));
// Назви, змінені в адмінпанелі (артикул → назва)
let nameCache = null;
const names = () => nameCache || (nameCache = store.names().catch((e) => { nameCache = null; throw e; }));
const nameOf = (p, ren) => (Object.hasOwn(ren, p.sku) ? ren[p.sku] : p.name);
const priced = (p, ov) => (Object.hasOwn(ov, p.sku) ? { price: ov[p.sku][0], old: ov[p.sku][1], changed: true } : { price: p.price, old: p.old, changed: false });

// Опис і фото, змінені в адмінпанелі
let mediaCache = null;
const media = () => mediaCache || (mediaCache = store.mediaIndex().catch((e) => { mediaCache = null; throw e; }));
const DESCS = (() => {
  try {
    const js = fs.readFileSync(path.join(__dirname, 'public', 'desc.js'), 'utf8');
    return JSON.parse(js.slice(js.indexOf('{'), js.lastIndexOf('}') + 1));
  } catch (e) { return {}; }
})();

async function product(sku, res) {
  const i = CATALOG.findIndex((x) => x.sku === sku);
  if (i < 0) return send(res, 404, { error: 'Товар не знайдено' });
  const [ren, all] = await Promise.all([names(), media()]);
  const m = all[sku] || {};
  send(res, 200, { i, sku, name: nameOf(CATALOG[i], ren), desc: m.desc || DESCS[i] || '', v: m.photo ? m.v : 0, own: !!(m.desc || m.photo) });
}

async function setProduct(d, res) {
  const i = CATALOG.findIndex((x) => x.sku === str(d.sku, 40));
  if (i < 0) return send(res, 404, { error: 'Товар не знайдено' });
  const sku = CATALOG[i].sku, change = {};
  if (d.reset === true) Object.assign(change, { desc: null, photo: null });
  else {
    if (d.desc !== undefined) {
      const text = str(d.desc, 10000);
      change.desc = text && text !== String(DESCS[i] || '').trim() ? text : null;
    }
    if (d.photo !== undefined) {
      const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(d.photo));
      const buf = m && Buffer.from(m[1], 'base64');
      if (!buf || buf.length > 900000 || buf[0] !== 0xff || buf[1] !== 0xd8) return send(res, 400, { error: 'Не вдалося прийняти фото' });
      change.photo = buf;
    }
  }
  await store.setMedia(sku, change);
  mediaCache = null;
  return product(sku, res);
}

// Правка одного товару: ціни, назва, кількість. Змінюється тільки те, що надіслано.
async function setPrice(d, res) {
  const p = CATALOG.find((x) => x.sku === str(d.sku, 40));
  if (!p) return send(res, 404, { error: 'Товар не знайдено' });
  const whole = (n) => Number.isInteger(n) && n >= 0 && n <= 1000000;
  const name = d.name === undefined ? undefined : str(d.name, 200);
  let value;
  if (name === '') return send(res, 400, { error: 'Назва не може бути порожньою' });
  if (d.price !== undefined) {
    const price = Number(d.price), old = Number(d.old || 0);
    if (!whole(price) || price < 1 || !whole(old)) return send(res, 400, { error: 'Ціна має бути цілим числом гривень, нова — більше нуля' });
    value = [price, old];
  }
  if (d.reset === true) value = null;
  if (value !== undefined) { await store.setPrice(p.sku, value); cache = null; }
  if (name !== undefined || d.reset === true) {
    const ren = { ...(await names()) };
    if (d.reset === true || name === p.name) delete ren[p.sku]; else ren[p.sku] = name;
    await store.setNames(ren);
    nameCache = null;
  }
  const [ov, ren] = await Promise.all([prices(), names()]);
  const c = priced(p, ov);
  send(res, 200, { ok: true, ...c, name: nameOf(p, ren), changed: c.changed || Object.hasOwn(ren, p.sku) });
}

// Підняти або знизити обидві ціни одразу на багатьох товарах. Відповідь містить попередні значення, щоб можна було скасувати.
async function bulkPrices(d, res) {
  const now = await prices();
  const before = {}, next = [];
  if (d.restore && typeof d.restore === 'object') {
    for (const [sku, v] of Object.entries(d.restore).slice(0, CATALOG.length)) {
      const ok = v === null || (Array.isArray(v) && v.every((n) => Number.isInteger(n) && n >= 0 && n <= 1000000));
      if (ok && CATALOG.some((p) => p.sku === sku)) next.push([sku, v && [v[0], v[1]]]);
    }
  } else {
    if (![1, 2, 3, 5].includes(Math.abs(d.percent)) || !Array.isArray(d.skus)) return send(res, 400, { error: 'Виберіть відсоток' });
    const wanted = new Set(d.skus);
    const up = (n) => (n ? Math.max(1, Math.min(1000000, Math.round(n * (100 + d.percent) / 100))) : 0);
    for (const p of CATALOG.filter((x) => wanted.has(x.sku))) {
      const c = priced(p, now);
      before[p.sku] = c.changed ? [c.price, c.old] : null;
      next.push([p.sku, [up(c.price), up(c.old || 0)]]);
    }
  }
  try {
    for (const [sku, v] of next) await store.setPrice(sku, v);
  } finally {
    cache = null;
  }
  send(res, 200, { ok: true, count: next.length, before });
}

// Товари замовлення: назва й ціна беруться з каталогу, а не з браузера покупця
function items(list, allowPrice, ov, ren) {
  const out = [];
  for (const x of Array.isArray(list) ? list.slice(0, 60) : []) {
    const sku = str(x.sku, 40);
    const i = CATALOG[x.i] && CATALOG[x.i].sku === sku ? x.i : CATALOG.findIndex((p) => p.sku === sku);
    const qty = Math.min(999, Math.max(1, Math.round(Number(x.qty)) || 1));
    const p = CATALOG[i];
    const price = allowPrice && Number.isFinite(Number(x.price)) && x.price !== '' && x.price != null
      ? Math.max(0, Math.round(Number(x.price))) : (p ? priced(p, ov).price : 0);
    if (p) out.push({ i, sku, name: nameOf(p, ren), price, qty });
    else if (allowPrice && x.name) out.push({ i: null, sku, name: str(x.name), price, qty });
  }
  return out;
}

function fields(d) {
  const c = d.customer || {}, v = d.delivery || {};
  return {
    customer: { name: str(c.name, 60), surname: str(c.surname, 60), middle: str(c.middle, 60), phone: str(c.phone, 30) },
    delivery: { way: str(v.way, 60), city: str(v.city, 160), post: str(v.post, 200) },
    pay: str(d.pay, 60),
  };
}
const total = (list) => list.reduce((s, x) => s + x.price * x.qty, 0);
const due = (list, pct) => total(list) - Math.round(total(list) * (pct || 0) / 100);

// Промокоди: видає продавець в адмінпанелі, відсоток знає лише сервер
const promoCode = (v) => str(v, 30).toUpperCase().replace(/\s+/g, '');
const kyivToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv' }).format(new Date());
async function findPromo(code) {
  const p = code && await store.promo(code);
  return p && p.used < p.uses && !(p.expires && p.expires < kyivToday()) ? p : null;
}
async function createPromo(d, res) {
  const percent = Number(d.percent), uses = Number(d.uses || 1), expires = str(d.expires, 10), own = promoCode(d.code);
  if (!Number.isInteger(percent) || percent < 1 || percent > 50) return send(res, 400, { error: 'Знижка має бути від 1 до 50%' });
  if (!Number.isInteger(uses) || uses < 1 || uses > 10000) return send(res, 400, { error: 'Кількість використань: від 1 до 10000' });
  if (expires && !(/^\d{4}-\d{2}-\d{2}$/.test(expires) && expires >= kyivToday())) return send(res, 400, { error: 'Термін дії вже минув' });
  if (own && !/^[A-ZА-ЯІЇЄҐ0-9-]{4,30}$/.test(own)) return send(res, 400, { error: 'Код: 4–30 літер, цифр або дефісів' });
  // без схожих символів (0/O, 1/I), щоб код легко було продиктувати
  const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const random = () => 'KS-' + Array.from({ length: 6 }, () => ABC[crypto.randomInt(ABC.length)]).join('');
  const p = { code: own || random(), percent, uses, used: 0, expires, note: str(d.note, 200), createdAt: new Date().toISOString() };
  if (!await store.addPromo(p)) return send(res, 409, { error: 'Такий код уже є' });
  send(res, 200, p);
}

// Коробки з подарунками: продавець задає кількість, відсотки й період; відсоток видає тільки сервер
const dayNo = (d) => Date.parse(d + 'T00:00:00Z') / 864e5;
// скільки коробок ще можна відкрити сьогодні (за рівномірного розподілу — частка за дні, що минули)
function boxesLeft(c, today = kyivToday()) {
  if (c.stopped || today < c.from || today > c.to) return 0;
  const given = c.boxes.filter((b) => b.claimed).length;
  const open = c.spread ? Math.ceil(c.boxes.length * (dayNo(today) - dayNo(c.from) + 1) / (dayNo(c.to) - dayNo(c.from) + 1)) : c.boxes.length;
  return Math.max(0, Math.min(open, c.boxes.length) - given);
}
const activeCampaign = async () => (await store.campaigns()).find((c) => boxesLeft(c) > 0) || null;
async function claimGift(id) {
  const c = await activeCampaign();
  if (!c || c.id !== id) return null;
  const token = crypto.randomBytes(12).toString('hex');
  const box = await store.claimBox(c.id, token);
  return box ? { ...box, token } : null;
}
// подарунок діє ще 7 днів після закінчення періоду, «на наступну покупку» — 90 днів
async function findGift(token) {
  const b = token && await store.box(token);
  return b && !b.used && dayNo(kyivToday()) <= dayNo(b.to) + (b.next ? 90 : 7) ? b : null;
}
async function createCampaign(d, res) {
  const from = str(d.from, 10), to = str(d.to, 10), date = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(dayNo(v));
  if (!date(from) || !date(to) || to < from) return send(res, 400, { error: 'Перевірте дати періоду' });
  if (to < kyivToday()) return send(res, 400, { error: 'Цей період уже минув' });
  const boxes = [];
  for (const g of Array.isArray(d.groups) ? d.groups.slice(0, 20) : []) {
    // у коробці або знижка у відсотках, або власний напис продавця
    const count = Number(g.count), label = str(g.label, 120), percent = label ? 0 : Number(g.percent);
    if (!Number.isInteger(count) || count < 1) return send(res, 400, { error: 'Кількість коробок — від 1' });
    if (!label && !(Number.isInteger(percent) && percent >= 1 && percent <= 50)) return send(res, 400, { error: 'Вкажіть знижку від 1 до 50% або напишіть свій подарунок' });
    if (boxes.length + count > 2000) return send(res, 400, { error: 'Не більше 2000 коробок за раз' });
    for (let i = 0; i < count; i++) boxes.push({ percent, label, next: g.next === true });
  }
  if (!boxes.length) return send(res, 400, { error: 'Додайте хоча б одну коробку' });
  await store.addCampaign({ id: crypto.randomBytes(6).toString('hex'), from, to, newOnly: d.newOnly !== false, spread: d.spread !== false }, boxes);
  send(res, 200, { ok: true, count: boxes.length });
}
// для адмінпанелі: підсумки замість окремих коробок
async function campaignList() {
  return (await store.campaigns()).map(({ boxes, ...c }) => ({
    ...c, total: boxes.length, given: boxes.filter((b) => b.claimed).length, used: boxes.filter((b) => b.used).length,
    groups: [...new Map(boxes.map((b) => [b.percent + '|' + b.next + '|' + b.label, b])).values()].sort((a, b) => a.percent - b.percent).map((g) => {
      const all = boxes.filter((b) => b.percent === g.percent && b.label === g.label && b.next === g.next);
      return { percent: g.percent, label: g.label, next: g.next, count: all.length, given: all.filter((b) => b.claimed).length };
    }),
  }));
}

// Повторна спроба після невдалої оплати: те саме замовлення, а не друге. Знижка й подарунок лишаються.
async function retryOrder(d, text, list) {
  const r = d.retry || {}, id = Number(r.id);
  const o = Number.isInteger(id) && id > 0 && await store.get(id);
  if (!o || o.token !== str(r.t, 40) || o.status !== 'new' || !list.length) return null;
  await pay.refresh(o);
  if (['success', 'processing', 'hold', 'reversed'].includes(o.payStatus)) return null;
  Object.assign(o, fields(d), { items: list, total: due(list, o.discount), text, invoiceId: '', payUrl: '', payStatus: '', paid: 0, updatedAt: new Date().toISOString() });
  await store.put(o);
  return o;
}

async function addOrder(d, text) {
  const list = items(d.items, false, await prices(), await names());
  if (d.retry) {
    const again = await retryOrder(d, text, list);
    if (again) return again;
  }
  // подарунок і промокод не складаються: діє більша знижка, і лише тоді код витрачається
  const giftToken = str(d.giftToken, 40), gift = await findGift(giftToken);
  let discount = gift ? gift.percent : 0, promo = '', promoFail = false, giftFail = !!giftToken && !gift;
  const code = promoCode(d.promo);
  if (code) {
    const p = await findPromo(code);
    if (p && p.percent <= discount) promo = '';
    else if (p && await store.usePromo(code)) { discount = p.percent; promo = code; }
    else promoFail = true;
  }
  // коробка зі знижкою витрачається, лише коли саме вона її дала; власний подарунок — разом із будь-яким замовленням
  let present = '';
  if (gift && (gift.label || !promo)) {
    if (await store.useBox(giftToken)) present = gift.label;
    else { giftFail = true; if (!promo) discount = 0; }
  }
  const saved = await store.add({
    createdAt: new Date().toISOString(), status: 'new', ...fields(d), items: list, discount, promo, gift: present, total: due(list, discount),
    text, ttn: '', note: promoFail ? 'Промокод ' + code + ' не спрацював' : giftFail ? 'Знижка з коробки не спрацювала' : '', token: crypto.randomBytes(12).toString('hex'),
  });
  return Object.assign(saved, { promoFail: promoFail || giftFail || Number(d.retry && d.retry.discount) > 0 });
}

// Статуси для кабінету покупця: тільки за власним номером і секретним ключем замовлення
async function statuses(params) {
  const out = {};
  for (const pair of String(params.get('o') || '').split(',').slice(0, 10)) {
    const [id, token] = pair.split(':');
    const o = /^\d{1,9}$/.test(id) && await store.get(Number(id));
    if (o && o.token === token) {
      if (pay.PENDING.has(o.payStatus)) await pay.refresh(o);
      out[id] = { status: o.status, ttn: o.ttn, total: o.total, paid: o.paid || 0, payStatus: o.payStatus || '', payUrl: o.payStatus === 'created' && o.status !== 'rejected' ? o.payUrl : '' };
    }
  }
  return out;
}

const sign = (exp) => exp + '.' + crypto.createHmac('sha256', KEY).update(String(exp)).digest('hex');
function authed(req) {
  const m = /(?:^|;\s*)adm=(\d+)\.([0-9a-f]{64})/.exec(req.headers.cookie || '');
  if (!enabled || !m || Number(m[1]) < Date.now()) return false;
  return crypto.timingSafeEqual(Buffer.from(sign(m[1]).split('.')[1]), Buffer.from(m[2]));
}
const cookie = (value, age, req) => `adm=${value}; Path=/admin; HttpOnly; SameSite=Strict; Max-Age=${age}`
  + (req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '');

async function login(req, res) {
  if (!enabled) return send(res, 503, { error: 'Пароль ще не задано. Додайте в Render змінну ADMIN_PASSWORD (щонайменше 8 символів).' });
  const ip = ipOf(req), now = Date.now();
  const times = (fails.get(ip) || []).filter((t) => now - t < 900000);
  if (times.length >= 5) return send(res, 429, { error: 'Забагато спроб. Зачекайте 15 хвилин.' });
  const d = await body(req);
  const h = (s) => crypto.createHash('sha256').update(String(s)).digest();
  if (!crypto.timingSafeEqual(h(d.password), h(PASS))) {
    fails.set(ip, [...times, now]);
    return send(res, 401, { error: 'Невірний пароль' });
  }
  fails.delete(ip);
  send(res, 200, { ok: true }, { 'Set-Cookie': cookie(sign(now + 7 * 864e5), 7 * 86400, req) });
}

async function update(d, res) {
  const o = await store.get(Number(d.id));
  if (!o) return send(res, 404, { error: 'Замовлення не знайдено' });
  if (d.remove === true) { await store.remove(o.id); return send(res, 200, { ok: true }); }
  if (d.status !== undefined) {
    if (!STATUSES.includes(d.status)) return send(res, 400, { error: 'Невідомий статус' });
    o.status = d.status;
  }
  if (d.ttn !== undefined) o.ttn = str(d.ttn, 40);
  if (d.note !== undefined) o.note = str(d.note, 1000);
  if (d.packed !== undefined) o.packed = d.packed === true;
  if (d.edit) {
    Object.assign(o, fields(d.edit));
    o.items = items(d.edit.items, true, await prices(), await names());
    o.total = due(o.items, o.discount);
  }
  o.updatedAt = new Date().toISOString();
  await store.put(o);
  send(res, 200, { ok: true });
}

const PAGE = { '/admin': ['admin.html', 'text/html'], '/admin/app.js': ['app.js', 'text/javascript'], '/admin/app.css': ['app.css', 'text/css'] };

async function handle(req, res, url) {
  try {
    const p = url.pathname.replace(/\/$/, '');
    const font = /^\/admin\/fonts\/(geist-(?:cyrillic|latin)(?:-ext)?-wght-normal\.woff2)$/.exec(p);
    if (font) {
      res.writeHead(200, { 'Content-Type': 'font/woff2', 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' });
      return res.end(fs.readFileSync(path.join(__dirname, 'admin', 'fonts', font[1])));
    }
    if (PAGE[p]) {
      res.writeHead(200, {
        'Content-Type': PAGE[p][1] + '; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; form-action 'self'", 'X-Content-Type-Options': 'nosniff',
      });
      return res.end(fs.readFileSync(path.join(__dirname, 'admin', PAGE[p][0])));
    }
    if (req.method === 'POST' && !String(req.headers['content-type']).startsWith('application/json')) return send(res, 415, {});
    if (p === '/admin/api/login' && req.method === 'POST') return await login(req, res);
    if (!authed(req)) return send(res, 401, { error: enabled ? '' : 'Пароль ще не задано. Додайте в Render змінну ADMIN_PASSWORD (щонайменше 8 символів).' });
    if (p === '/admin/api/logout' && req.method === 'POST') return send(res, 200, { ok: true }, { 'Set-Cookie': cookie('', 0, req) });
    if (p === '/admin/api/data') {
      const [orders, visits] = await Promise.all([store.list(), store.visits()]);
      await pay.refreshPending(orders);
      return send(res, 200, { online: pay.enabled, orders: orders.map(({ token, ...o }) => o), visits, storage: store.kind, sold: [...SOLD] });
    }
    if (p === '/admin/api/catalog') {
      const [ov, ren, med] = await Promise.all([prices(), names(), media()]);
      return send(res, 200, CATALOG.map((x, i) => ({ i, sku: x.sku, name: nameOf(x, ren), ...priced(x, ov), changed: priced(x, ov).changed || Object.hasOwn(ren, x.sku), v: med[x.sku] && med[x.sku].photo ? med[x.sku].v : 0 })));
    }
    if (p === '/admin/api/campaigns') return send(res, 200, await campaignList());
    if (p === '/admin/api/campaign' && req.method === 'POST') {
      const d = await body(req);
      if (d.stop) { await store.stopCampaign(str(d.stop, 20)); return send(res, 200, { ok: true }); }
      return await createCampaign(d, res);
    }
    if (p === '/admin/api/promos') return send(res, 200, await store.promos());
    if (p === '/admin/api/promo' && req.method === 'POST') {
      const d = await body(req);
      if (d.remove) { await store.removePromo(promoCode(d.remove)); return send(res, 200, { ok: true }); }
      return await createPromo(d, res);
    }
    if (p === '/admin/api/testpay' && req.method === 'POST') {
      if (!pay.enabled) return send(res, 400, { error: 'Спочатку додайте в Render змінну MONO_TOKEN' });
      const site = (process.env.SITE_URL || process.env.RENDER_EXTERNAL_URL || 'https://cooperstore.onrender.com').replace(/\/$/, '');
      try { return send(res, 200, { url: await pay.test(site) }); } catch (e) { return send(res, 502, { error: e.message }); }
    }
    if (p === '/admin/api/product') {
      return req.method === 'POST' ? await setProduct(await body(req, 1500000), res) : await product(str(url.searchParams.get('sku'), 40), res);
    }
    if (p === '/admin/api/prices' && req.method === 'POST') return await bulkPrices(await body(req), res);
    if (p === '/admin/api/price' && req.method === 'POST') return await setPrice(await body(req), res);
    if (p === '/admin/api/order' && req.method === 'POST') return await update(await body(req), res);
    send(res, 404, {});
  } catch (e) {
    console.log('Адмінпанель: ' + e.message);
    if (!res.headersSent) send(res, 500, { error: 'Помилка сервера або бази даних' });
  }
}

const skuAt = (i) => CATALOG[i] && CATALOG[i].sku;

module.exports = { handle, activeCampaign, claimGift, findPromo, promoCode, addOrder, statuses, store, prices, names, skuAt, media };
