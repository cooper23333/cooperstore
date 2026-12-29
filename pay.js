// Оплата карткою через еквайринг monobank (сторінка оплати monobank, на ній же Apple Pay і Google Pay).
// Токен лежить тільки в Render (MONO_TOKEN). Суму рахує сервер, а стан оплати перевіряється напряму в банку.
const store = require('./store');

const API = process.env.MONO_URL || 'https://api.monobank.ua/api/merchant/invoice/';
const TOKEN = (process.env.MONO_TOKEN || '').trim();
const ONLINE = new Set(['Apple Pay', 'Google Pay', 'Оплата картою']);
const PENDING = new Set(['created', 'processing', 'hold']);

async function call(path, payload) {
  const r = await fetch(API + path, {
    method: payload ? 'POST' : 'GET',
    headers: { 'X-Token': TOKEN, ...(payload && { 'Content-Type': 'application/json' }) },
    body: payload && JSON.stringify(payload),
    signal: AbortSignal.timeout(10000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('monobank ' + r.status + ' ' + (j.errText || j.errCode || ''));
  return j;
}

// Створює рахунок для замовлення; повертає адресу сторінки оплати або ''
async function invoice(o, site) {
  if (!TOKEN || !ONLINE.has(o.pay) || !(o.total > 0)) return '';
  try {
    const j = await call('create', {
      amount: o.total * 100,
      ccy: 980,
      merchantPaymInfo: { reference: String(o.id), destination: 'Замовлення № ' + o.id + ' у Kontora Systems' },
      redirectUrl: site + '/#cabinet',
      webHookUrl: site + '/pay/webhook',
    });
    if (!j.invoiceId || !/^https:\/\//.test(j.pageUrl)) throw new Error('порожня відповідь');
    Object.assign(o, { invoiceId: j.invoiceId, payUrl: j.pageUrl, payStatus: 'created', paid: 0 });
    await store.put(o);
    return o.payUrl;
  } catch (e) {
    console.log('Оплата: не вдалося створити рахунок для № ' + o.id + ': ' + e.message);
    return '';
  }
}

async function refresh(o) {
  if (!TOKEN || !o.invoiceId) return o;
  try {
    const j = await call('status?invoiceId=' + encodeURIComponent(o.invoiceId));
    const paid = j.status === 'success' ? Math.round(Number(j.finalAmount ?? j.amount) / 100) : 0;
    if (j.status && (j.status !== o.payStatus || paid !== o.paid)) {
      Object.assign(o, { payStatus: j.status, paid });
      await store.put(o);
      console.log('Оплата № ' + o.id + ': ' + j.status);
    }
  } catch (e) {
    console.log('Оплата: не вдалося перевірити № ' + o.id + ': ' + e.message);
  }
  return o;
}

// Неоплачені рахунки за останні 30 днів (не більше 10 за раз)
const refreshPending = (orders) => Promise.all(orders
  .filter((o) => PENDING.has(o.payStatus) && Date.now() - Date.parse(o.createdAt) < 30 * 864e5)
  .slice(0, 10).map(refresh));

// Повідомлення від банку: вмісту не довіряємо, стан запитуємо самі
async function webhook(invoiceId) {
  if (!/^[\w-]{5,64}$/.test(invoiceId)) return;
  const o = (await store.list()).find((x) => x.invoiceId === invoiceId);
  if (o) await refresh(o);
}

module.exports = { invoice, refresh, refreshPending, webhook, PENDING, enabled: !!TOKEN };
