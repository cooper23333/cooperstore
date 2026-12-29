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

function body(req) {
  return new Promise((resolve, reject) => {
    let s = '';
    req.on('data', (d) => { s += d; if (s.length > 40000) { req.destroy(); reject(new Error('big')); } });
    req.on('end', () => { try { resolve(JSON.parse(s)); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

// Змінені ціни (артикул → [нова, стара]) тримаються в пам'яті, щоб не питати базу на кожну сторінку
let cache = null;
const prices = () => cache || (cache = store.prices().catch((e) => { cache = null; throw e; }));
const priced = (p, ov) => (Object.hasOwn(ov, p.sku) ? { price: ov[p.sku][0], old: ov[p.sku][1], changed: true } : { price: p.price, old: p.old, changed: false });

async function setPrice(d, res) {
  const p = CATALOG.find((x) => x.sku === str(d.sku, 40));
  if (!p) return send(res, 404, { error: 'Товар не знайдено' });
  let value = null;
  if (d.reset !== true) {
    const price = Number(d.price), old = Number(d.old || 0);
    const ok = (n) => Number.isInteger(n) && n >= 0 && n <= 1000000;
    if (!ok(price) || price < 1 || !ok(old)) return send(res, 400, { error: 'Ціна має бути цілим числом гривень, нова — більше нуля' });
    value = [price, old];
  }
  await store.setPrice(p.sku, value);
  cache = null;
  send(res, 200, { ok: true, ...priced(p, await prices()) });
}

// Підняти обидві ціни одразу на багатьох товарах. Відповідь містить попередні значення, щоб можна було скасувати.
async function bulkPrices(d, res) {
  const now = await prices();
  const before = {}, next = [];
  if (d.restore && typeof d.restore === 'object') {
    for (const [sku, v] of Object.entries(d.restore).slice(0, CATALOG.length)) {
      const ok = v === null || (Array.isArray(v) && v.every((n) => Number.isInteger(n) && n >= 0 && n <= 1000000));
      if (ok && CATALOG.some((p) => p.sku === sku)) next.push([sku, v && [v[0], v[1]]]);
    }
  } else {
    if (![1, 2, 3, 5].includes(d.percent) || !Array.isArray(d.skus)) return send(res, 400, { error: 'Виберіть відсоток' });
    const wanted = new Set(d.skus);
    const up = (n) => Math.min(1000000, Math.round(n * (100 + d.percent) / 100));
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

// Залишки зі складу: з файлу приходять тільки артикул і кількість (закупівельні ціни не надсилаються)
async function setStock(d, res) {
  const known = new Set(CATALOG.map((p) => p.sku));
  const qty = {};
  for (const [sku, n] of Object.entries(d.qty || {}).slice(0, CATALOG.length)) {
    if (known.has(sku) && Number.isInteger(n) && n >= -100000 && n <= 1000000) qty[sku] = n;
  }
  if (!Object.keys(qty).length) return send(res, 400, { error: 'У файлі не знайдено жодного артикула з магазину' });
  await store.setStock({ at: new Date().toISOString(), qty });
  send(res, 200, { ok: true, count: Object.keys(qty).length });
}

// Товари замовлення: назва й ціна беруться з каталогу, а не з браузера покупця
function items(list, allowPrice, ov) {
  const out = [];
  for (const x of Array.isArray(list) ? list.slice(0, 60) : []) {
    const sku = str(x.sku, 40);
    const i = CATALOG[x.i] && CATALOG[x.i].sku === sku ? x.i : CATALOG.findIndex((p) => p.sku === sku);
    const qty = Math.min(999, Math.max(1, Math.round(Number(x.qty)) || 1));
    const p = CATALOG[i];
    const price = allowPrice && Number.isFinite(Number(x.price)) && x.price !== '' && x.price != null
      ? Math.max(0, Math.round(Number(x.price))) : (p ? priced(p, ov).price : 0);
    if (p) out.push({ i, sku, name: p.name, price, qty });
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

async function addOrder(d, text) {
  const list = items(d.items, false, await prices());
  return store.add({
    createdAt: new Date().toISOString(), status: 'new', ...fields(d), items: list, total: total(list),
    text, ttn: '', note: '', token: crypto.randomBytes(12).toString('hex'),
  });
}

// Статуси для кабінету покупця: тільки за власним номером і секретним ключем замовлення
async function statuses(params) {
  const out = {};
  for (const pair of String(params.get('o') || '').split(',').slice(0, 10)) {
    const [id, token] = pair.split(':');
    const o = /^\d{1,9}$/.test(id) && await store.get(Number(id));
    if (o && o.token === token) {
      if (pay.PENDING.has(o.payStatus)) await pay.refresh(o);
      out[id] = { status: o.status, ttn: o.ttn, total: o.total, paid: o.paid || 0, payUrl: o.payStatus === 'created' && o.status !== 'rejected' ? o.payUrl : '' };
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
    o.items = items(d.edit.items, true, await prices());
    o.total = total(o.items);
  }
  o.updatedAt = new Date().toISOString();
  await store.put(o);
  send(res, 200, { ok: true });
}

const PAGE = { '/admin': ['admin.html', 'text/html'], '/admin/app.js': ['app.js', 'text/javascript'], '/admin/app.css': ['app.css', 'text/css'] };

async function handle(req, res, url) {
  try {
    const p = url.pathname.replace(/\/$/, '');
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
      const [ov, stock] = await Promise.all([prices(), store.stock()]);
      const qty = (sku) => (stock && Object.hasOwn(stock.qty, sku) ? stock.qty[sku] : null);
      return send(res, 200, CATALOG.map((x, i) => ({ i, sku: x.sku, name: x.name, ...priced(x, ov), qty: qty(x.sku), stockAt: stock && stock.at })));
    }
    if (p === '/admin/api/testpay' && req.method === 'POST') {
      if (!pay.enabled) return send(res, 400, { error: 'Спочатку додайте в Render змінну MONO_TOKEN' });
      const site = (process.env.SITE_URL || process.env.RENDER_EXTERNAL_URL || 'https://cooperstore.onrender.com').replace(/\/$/, '');
      try { return send(res, 200, { url: await pay.test(site) }); } catch (e) { return send(res, 502, { error: e.message }); }
    }
    if (p === '/admin/api/stock' && req.method === 'POST') return await setStock(await body(req), res);
    if (p === '/admin/api/prices' && req.method === 'POST') return await bulkPrices(await body(req), res);
    if (p === '/admin/api/price' && req.method === 'POST') return await setPrice(await body(req), res);
    if (p === '/admin/api/order' && req.method === 'POST') return await update(await body(req), res);
    send(res, 404, {});
  } catch (e) {
    console.log('Адмінпанель: ' + e.message);
    if (!res.headersSent) send(res, 500, { error: 'Помилка сервера або бази даних' });
  }
}

module.exports = { handle, addOrder, statuses, store, prices };
