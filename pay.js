// Оплата карткою через еквайринг monobank (сторінка оплати monobank, на ній же Apple Pay і Google Pay).
// Токен лежить тільки в Render (MONO_TOKEN). Суму рахує сервер, а стан оплати перевіряється напряму в банку.
const crypto = require('crypto');
const store = require('./store');

const API = process.env.MONO_URL || 'https://api.monobank.ua/api/merchant/invoice/';
const TOKEN = (process.env.MONO_TOKEN || '').trim();
const ONLINE = new Set(['Оплата monobank', 'Apple Pay', 'Google Pay', 'Оплата картою']);
const PENDING = new Set(['created', 'processing', 'hold']);

async function call(path, payload) {
  const r = await fetch(new URL(path, API), {
    method: payload ? 'POST' : 'GET',
    headers: { 'X-Token': TOKEN, ...(payload && { 'Content-Type': 'application/json' }) },
    body: payload && JSON.stringify(payload),
    signal: AbortSignal.timeout(10000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('monobank ' + r.status + ' ' + (j.errText || j.errCode || ''));
  return j;
}

// Новий рахунок у monobank і запис про платіж у базі. amount — у копійках.
async function create(amount, destination, reference, orderId, site) {
  const key = crypto.randomBytes(12).toString('hex');
  // invoiceId ще невідомий, тому сторінка результату впізнає платіж за номером і ключем у базі
  const ref = crypto.randomBytes(8).toString('hex');
  const j = await call('create', {
    amount,
    ccy: 980,
    merchantPaymInfo: { reference, destination },
    redirectUrl: site + '/payment-result?p=' + ref + '&k=' + key,
    webHookUrl: site + '/api/payment/webhook',
  });
  if (!j.invoiceId || !/^https:\/\//.test(j.pageUrl)) throw new Error('порожня відповідь');
  const now = new Date().toISOString();
  const record = { orderId, status: 'created', amount, createdAt: now, updatedAt: now, key };
  await store.putPayment({ ...record, invoiceId: 'ref_' + ref, key: key + ':' + j.invoiceId });
  await store.putPayment({ ...record, invoiceId: j.invoiceId });
  console.log('Оплата: створено рахунок ' + j.invoiceId + ' на ' + amount / 100 + ' грн (' + reference + ')');
  return j;
}

// Створює рахунок для замовлення; повертає адресу сторінки оплати або ''
async function invoice(o, site) {
  if (!TOKEN || !ONLINE.has(o.pay) || !(o.total > 0)) return '';
  try {
    const j = await create(o.total * 100, 'Замовлення № ' + o.id + ' у Kontora Systems', String(o.id), o.id, site);
    Object.assign(o, { invoiceId: j.invoiceId, payUrl: j.pageUrl, payStatus: 'created', paid: 0 });
    await store.put(o);
    return o.payUrl;
  } catch (e) {
    console.log('Оплата: не вдалося створити рахунок для № ' + o.id + ': ' + e.message);
    return '';
  }
}

// Перевірочний платіж на 100 грн з адмінпанелі
async function test(site) {
  return (await create(10000, 'Тестова оплата', 'test-' + Date.now(), null, site)).pageUrl;
}

// Питає стан у банку й записує його в таблицю платежів і в замовлення
async function sync(invoiceId) {
  const record = await store.payment(invoiceId);
  if (!record) return null;
  const j = await call('status?invoiceId=' + encodeURIComponent(invoiceId));
  if (!j.status) return record;
  const kop = Number(j.status === 'success' ? j.finalAmount ?? j.amount : j.amount) || record.amount;
  if (j.status !== record.status || kop !== record.amount) {
    Object.assign(record, { status: j.status, amount: kop, updatedAt: new Date().toISOString() });
    await store.putPayment(record);
    console.log('Оплата: ' + invoiceId + ' → ' + j.status + ', ' + kop / 100 + ' грн');
  }
  const o = record.orderId && await store.get(record.orderId);
  if (o && o.invoiceId === invoiceId) {
    const paid = j.status === 'success' ? Math.round(kop / 100) : 0;
    if (o.payStatus !== j.status || o.paid !== paid) {
      Object.assign(o, { payStatus: j.status, paid });
      await store.put(o);
    }
  }
  return record;
}

async function refresh(o) {
  if (!TOKEN || !o.invoiceId) return o;
  try {
    const r = await sync(o.invoiceId);
    if (r) Object.assign(o, { payStatus: r.status, paid: r.status === 'success' ? Math.round(r.amount / 100) : 0 });
  } catch (e) {
    console.log('Оплата: не вдалося перевірити № ' + o.id + ': ' + e.message);
  }
  return o;
}

// Неоплачені рахунки за останні 30 днів (не більше 10 за раз)
const refreshPending = (orders) => Promise.all(orders
  .filter((o) => PENDING.has(o.payStatus) && Date.now() - Date.parse(o.createdAt) < 30 * 864e5)
  .slice(0, 10).map(refresh));

// Стан платежу для сторінки «результат оплати»: тільки з ключем із посилання
async function result(ref, key) {
  if (!TOKEN || !/^[0-9a-f]{16}$/.test(ref)) return null;
  const link = await store.payment('ref_' + ref);
  const [k, invoiceId] = link ? link.key.split(':') : [];
  if (!invoiceId || k !== key) return null;
  const r = await sync(invoiceId).catch(() => store.payment(invoiceId));
  return { status: r.status, amount: r.amount / 100, order: r.orderId };
}

// Публічний ключ банку: тримаємо в пам'яті, перезапитуємо при невдалій перевірці (не частіше разу на хвилину)
let pubkey = null, fetched = 0;
async function loadKey() {
  fetched = Date.now();
  const j = await call('../pubkey');
  pubkey = crypto.createPublicKey(Buffer.from(j.key, 'base64').toString());
}
async function verified(raw, xSign) {
  const check = () => { try { return crypto.verify('sha256', raw, pubkey, Buffer.from(xSign, 'base64')); } catch (e) { return false; } };
  if (!xSign) return false;
  if (pubkey && check()) return true;
  if (Date.now() - fetched < 60000) return false;
  await loadKey();
  return check();
}

// Повідомлення від банку. Повертає код відповіді: не 200 — monobank повторить спробу.
async function webhook(raw, xSign) {
  let d = {};
  try { d = JSON.parse(raw.toString('utf8')); } catch (e) { /* не JSON */ }
  const id = String(d.invoiceId || '');
  let ok = false;
  try {
    ok = TOKEN && await verified(raw, String(xSign || ''));
  } catch (e) {
    console.log('Webhook: не вдалося отримати ключ банку: ' + e.message);
    return 500;
  }
  console.log('Webhook: invoiceId=' + JSON.stringify(id.slice(0, 64)) + ' status=' + JSON.stringify(String(d.status).slice(0, 20))
    + ' amount=' + Number(d.amount) + ' підпис=' + (ok ? 'вірний' : 'НЕВІРНИЙ') + ' ' + raw.length + ' байт');
  if (!ok) return 403;
  try {
    // стан беремо з банку, а не з тіла: повідомлення можуть приходити не по порядку
    await sync(id);
    return 200;
  } catch (e) {
    console.log('Webhook: ' + e.message);
    return 500;
  }
}

module.exports = { invoice, test, refresh, refreshPending, result, webhook, PENDING, enabled: !!TOKEN };
