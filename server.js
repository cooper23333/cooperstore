// Сайт CooperStore і пошук відділень Нової пошти.
// Ключ береться зі змінної середовища NP_KEY і не потрапляє в браузер.
const http = require('http');
const fs = require('fs');
const path = require('path');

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

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/np') return novaPoshta(url.searchParams, res);
  // /ua/назва-товару відкриває ту саму сторінку
  const name = url.pathname === '/' || /^\/ua\/[a-z0-9-]+\/?$/.test(url.pathname) ? 'index.html' : url.pathname.slice(1);
  if (!FILES.has(name)) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(name)] || 'application/octet-stream' });
  fs.createReadStream(path.join(ROOT, name)).pipe(res);
}).listen(process.env.PORT || 3000);
