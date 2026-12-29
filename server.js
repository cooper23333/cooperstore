// Сайт Kontora Systems і пошук відділень Нової пошти.
// Ключ береться зі змінної середовища NP_KEY і не потрапляє в браузер.
const http = require('http');
const fs = require('fs');
const path = require('path');
const admin = require('./admin');
const pay = require('./pay');

const ROOT = path.join(__dirname, 'public');
const NP_URL = process.env.NP_URL || 'https://api.novaposhta.ua/v2.0/json/';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };
// Віддаємо тільки файли, що є в public
const FILES = new Set(fs.readdirSync(ROOT));

function send(res, code, data) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(data));
}

async function novaPoshta(params, res) {
  const key = process.env.NP_KEY;
  if (!key) return send(res, 500, { error: 'Не задано NP_KEY' });
  const q = (params.get('q') || '').trim().slice(0, 100);
  const city = params.get('city') || '';
  let calledMethod, methodProperties;
  if (city) {
    if (!/^[0-9a-f-]{36}$/i.test(city)) return send(res, 400, { error: 'Невірне місто' });
    calledMethod = 'getWarehouses';
    methodProperties = { CityRef: city, FindByString: q, Limit: '50', Page: '1' };
  } else {
    if (q.length < 2) return send(res, 200, { items: [] });
    calledMethod = 'searchSettlements';
    methodProperties = { CityName: q, Limit: '20', Page: '1' };
  }
  try {
    const r = await fetch(NP_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey: key, modelName: 'AddressGeneral', calledMethod, methodProperties }),
      signal: AbortSignal.timeout(10000),
    });
    const j = await r.json();
    if (!j.success) return send(res, 502, { error: [].concat(j.errors || []).join('; ') || 'Помилка Нової пошти' });
    const items = city
      ? j.data.map((w) => ({ name: w.Description }))
      : ((j.data[0] && j.data[0].Addresses) || []).filter((a) => a.DeliveryCity).map((a) => ({ name: a.Present, ref: a.DeliveryCity }));
    send(res, 200, { items });
  } catch (e) {
    send(res, 502, { error: 'Нова пошта не відповідає' });
  }
}

// SEO: заголовок і опис для кожного товару, карта сайту
const SITE = (process.env.SITE_URL || process.env.RENDER_EXTERNAL_URL || 'https://cooperstore.onrender.com').replace(/\/$/, '');
const SEO = JSON.parse(fs.readFileSync(path.join(__dirname, 'seo.json'), 'utf8'));
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const HOME = ['Kontora Systems — магазин', 'Інтернет-магазин Kontora Systems: електроніка, товари для дому, спорту, дітей і тварин. Доставка Новою поштою.'];
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// картинка товару для прев’ю посилання у месенджерах
const SLUGS = Object.keys(SEO);
const img = (url) => {
  const i = SLUGS.indexOf(url.split('/ua/')[1]);
  return i < 0 ? '' : `\n<meta property="og:image" content="${SITE}/img/${i}.jpg">\n<meta name="twitter:card" content="summary_large_image">`;
};

async function page(res, code, title, desc, url) {
  // змінені в адмінпанелі ціни; якщо база не відповідає за 3 с, показуємо ціни з каталогу
  const soon = (x) => Promise.race([x.catch(() => ({})), new Promise((r) => setTimeout(r, 3000, {}).unref())]);
  const [prices, names, media] = await Promise.all([soon(admin.prices()), soon(admin.names()), soon(admin.media())]);
  // власні фото (номер товару → версія) та описи (артикул → текст) з адмінпанелі
  const photos = {}, descs = {};
  SLUGS.forEach((s, i) => {
    const m = media[admin.skuAt(i)];
    if (m && m.photo) photos[i] = m.v;
    if (m && m.desc) descs[admin.skuAt(i)] = m.desc;
  });
  const mine = descs[admin.skuAt(SLUGS.indexOf(url.split('/ua/')[1]))];
  if (mine) desc = mine.replace(/\s+/g, ' ').slice(0, 160);
  const js = (x) => JSON.stringify(x).replace(/</g, '\\u003c');
  // назва товару, змінена в адмінпанелі, потрапляє і в заголовок його сторінки
  const own = names[admin.skuAt(SLUGS.indexOf(url.split('/ua/')[1]))];
  if (own) title = own + ' — Kontora Systems';
  const head = `<script>window.PRICES=${JSON.stringify(prices).replace(/</g, '\\u003c')};window.NAMES=${JSON.stringify(names).replace(/</g, '\\u003c')};window.PHOTOS=${js(photos)};window.DESCS=${js(descs)};window.PAY_ONLINE=${pay.enabled}</script>
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${esc(url)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(url)}">${img(url)}`;
  res.writeHead(code, { 'Content-Type': TYPES['.html'], 'Cache-Control': 'no-cache' });
  res.end(HTML.replace(/<title>[^<]*<\/title>/, () => head));
}

function text(res, type, body) {
  res.writeHead(200, { 'Content-Type': type + '; charset=utf-8' });
  res.end(body);
}

// Замовлення: завжди пишеться в журнал сервера і передається в CRM (CRM_URL) та/або Telegram (TG_TOKEN, TG_CHAT).
// Не більше 5 за 10 хвилин з однієї адреси.
const TG_URL = process.env.TG_URL || 'https://api.telegram.org';
const recent = new Map();

async function forward(url, data) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(10000),
  });
  return r;
}

function order(req, res) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',').pop().trim();
  const now = Date.now();
  const times = (recent.get(ip) || []).filter((t) => now - t < 600000);
  if (times.length >= 5) return send(res, 429, { sent: false });
  recent.set(ip, [...times, now]);
  let body = '';
  req.on('data', (d) => { body += d; if (body.length > 20000) req.destroy(); });
  req.on('end', async () => {
    let text, data;
    try { data = JSON.parse(body); text = String(data.text || '').slice(0, 3900); } catch (e) { text = ''; }
    if (!text) return send(res, 400, { sent: false });
    let saved;
    try {
      saved = await admin.addOrder(data, text);
    } catch (e) {
      // База недоступна: замовлення лишається в журналі, покупець бачить прохання зателефонувати
      console.log('ЗАМОВЛЕННЯ НЕ ЗБЕРЕЖЕНО (' + e.message + ') ' + JSON.stringify(text));
      return send(res, 500, { sent: false });
    }
    console.log('Нове замовлення № ' + saved.id);
    try {
      if (process.env.CRM_URL) await forward(process.env.CRM_URL, { text, createdAt: new Date().toISOString() });
      if (process.env.TG_TOKEN && process.env.TG_CHAT) {
        await forward(`${TG_URL}/bot${process.env.TG_TOKEN}/sendMessage`, { chat_id: process.env.TG_CHAT, text });
      }
    } catch (e) {
      console.log('Не вдалося переслати замовлення далі');
    }
    const payUrl = await pay.invoice(saved, SITE);
    send(res, 200, { sent: true, id: saved.id, token: saved.token, payUrl, promoFail: saved.promoFail });
  });
}

// Перевірка промокоду покупцем: не більше 15 спроб за 10 хвилин, щоб коди не підбирали
const tries = new Map();
function promo(req, res) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',').pop().trim();
  const now = Date.now(), times = (tries.get(ip) || []).filter((t) => now - t < 600000);
  if (times.length >= 15) return send(res, 429, { error: 'Забагато спроб. Зачекайте 10 хвилин.' });
  tries.set(ip, [...times, now]);
  let body = '';
  req.on('data', (d) => { body += d; if (body.length > 500) req.destroy(); });
  req.on('end', async () => {
    try {
      const p = await admin.findPromo(admin.promoCode(JSON.parse(body).code));
      if (!p) return send(res, 404, { error: 'Такого промокоду немає або він уже використаний' });
      send(res, 200, { code: p.code, percent: p.percent });
    } catch (e) { send(res, 500, { error: 'Не вдалося перевірити код, спробуйте ще раз' }); }
  });
}

// Коробки: чи є що роздавати, і відкриття коробки (не більше 5 на добу з однієї адреси)
const opened = new Map();
function gift(req, res) {
  if (req.method !== 'POST') {
    return admin.activeCampaign().then((c) => send(res, 200, c ? { id: c.id, newOnly: c.newOnly } : {}), () => send(res, 200, {}));
  }
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',').pop().trim();
  const now = Date.now(), times = (opened.get(ip) || []).filter((t) => now - t < 86400000);
  if (times.length >= 5) return send(res, 429, {});
  opened.set(ip, [...times, now]);
  let body = '';
  req.on('data', (d) => { body += d; if (body.length > 500) req.destroy(); });
  req.on('end', async () => {
    try {
      const got = await admin.claimGift(String(JSON.parse(body).c));
      send(res, got ? 200 : 404, got || {});
    } catch (e) { send(res, 500, {}); }
  });
}

async function photo(res, i) {
  try {
    const sku = admin.skuAt(i), m = sku && (await admin.media())[sku];
    const own = m && m.photo && await admin.store.photo(sku);
    if (own) {
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-cache' });
      return res.end(own);
    }
  } catch (e) { console.log('Фото: ' + e.message); }
  const file = path.join(ROOT, 'img', i + '.jpg');
  if (!fs.existsSync(file)) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=86400' });
  fs.createReadStream(file).pipe(res);
}

// Тіло потрібне байт у байт: підпис monobank рахується саме від нього
function webhook(req, res) {
  const parts = [];
  let size = 0;
  req.on('data', (d) => { size += d.length; if (size > 100000) return req.destroy(); parts.push(d); });
  req.on('end', () => pay.webhook(Buffer.concat(parts), req.headers['x-sign']).then((code) => send(res, code, {}), () => send(res, 500, {})));
}

// Сторінка, на яку покупець повертається після оплати
const RESULT = { '/payment-result': ['result.html', 'text/html'], '/payment-result.js': ['result.js', 'text/javascript'] };

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/admin' || url.pathname.startsWith('/admin/')) return admin.handle(req, res, url);
  if (url.pathname === '/np') return novaPoshta(url.searchParams, res);
  if (url.pathname === '/api/payment/webhook' && req.method === 'POST') return webhook(req, res);
  if (url.pathname === '/api/payment/status') {
    return pay.result(url.searchParams.get('p') || '', url.searchParams.get('k') || '')
      .then((r) => send(res, r ? 200 : 404, r || {}), () => send(res, 500, {}));
  }
  if (RESULT[url.pathname]) {
    res.writeHead(200, { 'Content-Type': RESULT[url.pathname][1] + '; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer' });
    return res.end(fs.readFileSync(path.join(__dirname, 'pay', RESULT[url.pathname][0])));
  }
  if (url.pathname === '/order-status') return admin.statuses(url.searchParams).then((o) => send(res, 200, o), () => send(res, 500, {}));
  // перегляди сторінок (без роботів) для аналітики
  if (req.method === 'GET' && (url.pathname === '/' || url.pathname.startsWith('/ua/')) && /Mozilla/.test(req.headers['user-agent'] || '') && !/bot|crawl|spider|preview|externalhit/i.test(req.headers['user-agent'])) {
    admin.store.visit().catch(() => {});
  }
  if (url.pathname === '/order' && req.method === 'POST') return order(req, res);
  if (url.pathname === '/promo' && req.method === 'POST') return promo(req, res);
  if (url.pathname === '/gift') return gift(req, res);
  if (url.pathname === '/' || url.pathname === '/index.html') return page(res, 200, HOME[0], HOME[1], SITE + '/');
  // /ua/назва-товару відкриває ту саму сторінку з власним заголовком
  const product = url.pathname.match(/^\/ua\/([a-z0-9-]+)\/?$/);
  if (product) {
    const slug = product[1];
    if (!Object.hasOwn(SEO, slug)) return page(res, 404, HOME[0], HOME[1], SITE + '/');
    return page(res, 200, SEO[slug][0] + ' — Kontora Systems', SEO[slug][1], SITE + '/ua/' + slug);
  }
  if (url.pathname === '/robots.txt') return text(res, 'text/plain', `User-agent: *\nDisallow: /np\nSitemap: ${SITE}/sitemap.xml\n`);
  if (url.pathname === '/sitemap.xml') {
    const urls = ['/', ...Object.keys(SEO).map((k) => '/ua/' + k)].map((u) => `<url><loc>${esc(SITE + u)}</loc></url>`);
    return text(res, 'application/xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join('')}</urlset>`);
  }
  // фото товарів: змінене в адмінпанелі береться з бази, інакше файл з каталогу
  const img = url.pathname.match(/^\/img\/(\d{1,4})\.jpg$/);
  if (img) return photo(res, Number(img[1]));
  const name = url.pathname.slice(1);
  if (!FILES.has(name) || name === 'img') { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(name)] || 'application/octet-stream' });
  fs.createReadStream(path.join(ROOT, name)).pipe(res);
}).listen(process.env.PORT || 3000);
