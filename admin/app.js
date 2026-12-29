'use strict';
const $ = (id) => document.getElementById(id);
const NAMES = { new: 'В обробці', accepted: 'Прийнято', shipped: 'В дорозі', done: 'Виконано', rejected: 'Відхилено' };
let data = { orders: [], visits: {}, sold: [] }, filter = '', catalog = null;

// Увесь текст вставляється як текст, а не як HTML: дані покупців не можуть виконати код
function el(tag, text, cls) {
  const x = document.createElement(tag);
  if (text !== undefined && text !== '') x.textContent = text;
  if (cls) x.className = cls;
  return x;
}
const btn = (text, fn, cls) => { const b = el('button', text, cls); b.type = 'button'; b.onclick = fn; return b; };
const money = (n) => Number(n || 0).toLocaleString('uk-UA') + ' грн';
const day = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv' }).format(d);
const when = (s) => new Date(s).toLocaleString('uk-UA', { timeZone: 'Europe/Kyiv', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const fio = (c) => [c.surname, c.name, c.middle].filter(Boolean).join(' ');

async function api(path, payload) {
  const r = await fetch('/admin/api/' + path, payload === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== 'login') { show(false); $('lerr').textContent = j.error || ''; }
  if (!r.ok) throw new Error(j.error || 'Помилка ' + r.status);
  return j;
}
function show(inside) { $('login').hidden = inside; $('app').hidden = !inside; if (!inside && $('dlg').open) $('dlg').close(); }

async function load() {
  try { data = await api('data'); } catch (e) { if (!$('app').hidden) alert(e.message); return; }
  show(true);
  render();
}

function card(title, value, note) {
  const c = el('div', '', 'card');
  c.append(el('span', title), el('b', value), el('small', note || ''));
  return c;
}

function render() {
  $('warn').hidden = data.storage === 'db';
  $('warn').dataset.on = data.storage === 'db' ? '' : '1';
  $('warn').textContent = 'База даних не підключена: замовлення зберігаються тимчасово і зникнуть після перезапуску сервера. Додайте в Render змінну DATABASE_URL.';
  const now = new Date(), today = day(now);
  const days = [...Array(30)].map((_, k) => day(new Date(now - k * 864e5)));
  const sold = data.orders.filter((o) => data.sold.includes(o.status));
  const sum = (list) => list.reduce((s, o) => s + o.total, 0);
  const in30 = (o) => days.includes(day(new Date(o.createdAt)));
  const isToday = (o) => day(new Date(o.createdAt)) === today;
  const clients = new Set(data.orders.map((o) => o.customer.phone.replace(/\D/g, '')).filter(Boolean));
  const visits = (list) => list.reduce((s, d) => s + (data.visits[d] || 0), 0);
  $('cards').replaceChildren(
    card('В обробці', data.orders.filter((o) => o.status === 'new').length, 'чекають на вас'),
    card('Продажі', sold.length, 'за 30 днів: ' + sold.filter(in30).length),
    card('Виручка', money(sum(sold)), 'за 30 днів: ' + money(sum(sold.filter(in30)))),
    card('Середній чек', money(sold.length ? Math.round(sum(sold) / sold.length) : 0)),
    card('Усього замовлень', data.orders.length, 'сьогодні: ' + data.orders.filter(isToday).length),
    card('Клієнти', clients.size, 'за номерами телефонів'),
    card('Перегляди сайту', visits(days), 'за 30 днів, сьогодні: ' + visits([today])),
  );
  const last = days.slice(0, 14).reverse(), counts = last.map((d) => data.orders.filter((o) => day(new Date(o.createdAt)) === d).length), max = Math.max(1, ...counts);
  $('chart').replaceChildren(...last.map((d, k) => {
    const col = el('div'), ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), r = document.createElementNS(ns, 'rect');
    svg.setAttribute('viewBox', '0 0 10 100'); svg.setAttribute('preserveAspectRatio', 'none');
    const h = counts[k] / max * 100;
    r.setAttribute('x', '0'); r.setAttribute('width', '10'); r.setAttribute('y', String(100 - h)); r.setAttribute('height', String(h));
    svg.append(r);
    col.append(el('span', String(counts[k])), svg, el('span', d.slice(8) + '.' + d.slice(5, 7)));
    return col;
  }));
  const top = new Map();
  for (const o of sold) for (const x of o.items) { const t = top.get(x.sku) || { name: x.name, qty: 0 }; t.qty += x.qty; top.set(x.sku, t); }
  const best = [...top.values()].sort((a, b) => b.qty - a.qty).slice(0, 8);
  $('top').replaceChildren(...(best.length ? best.map((t) => el('li', t.name.slice(0, 70) + ' — ' + t.qty + ' шт.')) : [el('li', 'Поки немає прийнятих замовлень')]));
  $('filters').replaceChildren(...[['', 'Усі'], ...Object.entries(NAMES)].map(([k, n]) => {
    const count = k ? data.orders.filter((o) => o.status === k).length : data.orders.length;
    return btn(n + ' (' + count + ')', () => { filter = k; render(); }, 'alt' + (filter === k ? ' on' : ''));
  }));
  list();
}

async function change(payload) {
  try { await api('order', payload); } catch (e) { alert(e.message); return false; }
  await load();
  return true;
}

function list() {
  const q = $('search').value.trim().toLowerCase();
  const rows = data.orders.filter((o) => (!filter || o.status === filter)
    && (!q || [o.id, o.customer.phone, fio(o.customer), o.ttn, ...o.items.map((x) => x.sku + ' ' + x.name)].join(' ').toLowerCase().includes(q)));
  $('orders').replaceChildren(...(rows.length ? rows.map(orderRow) : [el('p', 'Замовлень немає')]));
}

function orderRow(o) {
  const box = el('article', '', 'order ' + o.status);
  const a = el('div'); a.append(el('p', '№ ' + o.id), el('small', when(o.createdAt)), el('p'), el('span', NAMES[o.status], 'badge ' + o.status));
  const b = el('div'), tel = el('a', o.customer.phone); tel.href = 'tel:' + o.customer.phone.replace(/[^\d+]/g, ''); tel.style.color = '#2dd4bf';
  b.append(el('p', fio(o.customer) || 'Без імені'), tel, el('p', [o.delivery.way, o.delivery.city, o.delivery.post].filter(Boolean).join(', ')), el('small', 'Оплата: ' + (o.pay || '—')));
  if (o.invoiceId) {
    const ok = o.payStatus === 'success';
    const label = ok ? 'Оплачено ' + money(o.paid) + (o.paid < o.total ? ' (менше за суму замовлення)' : '')
      : { reversed: 'Кошти повернено', failure: 'Оплата не пройшла', expired: 'Рахунок прострочено', processing: 'Оплата обробляється' }[o.payStatus] || 'Не оплачено';
    const line = el('p'); line.append(el('span', label, 'badge ' + (ok && o.paid >= o.total ? 'done' : 'rejected'))); b.append(line);
  }
  if (o.ttn) b.append(el('p', 'ТТН: ' + o.ttn));
  if (o.note) b.append(el('p', 'Нотатка: ' + o.note));
  const c = el('div');
  for (const x of o.items) {
    const it = el('div', '', 'it');
    if (x.i !== null) { const im = el('img'); im.src = '/img/' + x.i + '.jpg'; im.alt = ''; im.loading = 'lazy'; it.append(im); }
    it.append(el('span', x.name.slice(0, 80) + ' · арт. ' + x.sku + ' · ' + x.qty + ' × ' + money(x.price)));
    c.append(it);
  }
  if (!o.items.length) c.append(el('p', o.text || 'Без товарів'));
  const acts = el('div', '', 'acts'), set = (status, extra) => change({ id: o.id, status, ...extra });
  if (o.status === 'new') acts.append(btn('✓ Прийняти', () => set('accepted'), 'ok'), btn('✕ Відхилити', () => { if (confirm('Відхилити замовлення № ' + o.id + '?')) set('rejected'); }, 'no'));
  if (o.status === 'accepted') acts.append(btn('Відправлено (ввести ТТН)', () => { const t = prompt('Номер ТТН Нової пошти', o.ttn); if (t !== null) set('shipped', { ttn: t }); }));
  if (o.status === 'shipped') acts.append(btn('✓ Виконано', () => set('done'), 'ok'));
  const sel = el('select'); sel.style.width = 'auto'; sel.setAttribute('aria-label', 'Статус');
  for (const [k, n] of Object.entries(NAMES)) { const op = el('option', 'Статус: ' + n); op.value = k; op.selected = k === o.status; sel.append(op); }
  sel.onchange = () => set(sel.value);
  acts.append(btn('Редагувати', () => edit(o), 'alt'), sel, btn('Видалити', () => { if (confirm('Видалити замовлення № ' + o.id + ' назавжди?')) change({ id: o.id, remove: true }); }, 'alt'));
  box.append(a, b, c, el('div', money(o.total), 'sum'), acts);
  return box;
}

async function edit(o) {
  if (!catalog) { try { catalog = await api('catalog'); } catch (e) { alert(e.message); return; } }
  const dlg = $('dlg'), inputs = {};
  const field = (key, label, value, area) => {
    const w = el('div'), i = el(area ? 'textarea' : 'input'); i.value = value || ''; i.id = 'f-' + key;
    const l = el('label', label); l.htmlFor = i.id; w.append(l, i); inputs[key] = i; return w;
  };
  const pair = (...x) => { const w = el('div', '', 'pair'); w.append(...x); return w; };
  const rows = el('div');
  const addRow = (x) => {
    const r = el('div', '', 'row'), qty = el('input'), price = el('input');
    qty.type = price.type = 'number'; qty.min = 1; price.min = 0; qty.value = x.qty; price.value = x.price;
    qty.setAttribute('aria-label', 'Кількість'); price.setAttribute('aria-label', 'Ціна за штуку');
    r.append(el('span', x.name.slice(0, 60) + ' (' + x.sku + ')'), qty, price, btn('✕', () => r.remove(), 'alt'));
    r.item = () => ({ i: x.i, sku: x.sku, name: x.name, qty: qty.value, price: price.value });
    rows.append(r);
  };
  o.items.forEach(addRow);
  const sku = el('input'), opts = el('datalist'); sku.placeholder = 'Додати товар: артикул або назва'; sku.setAttribute('list', 'skus'); opts.id = 'skus';
  catalog.forEach((p, i) => { const op = el('option'); op.value = p.sku; op.label = p.name.slice(0, 70) + ' — ' + p.price + ' грн'; op.dataset.i = i; opts.append(op); });
  sku.onchange = () => { const i = catalog.findIndex((p) => p.sku === sku.value); if (i >= 0) { addRow({ i, ...catalog[i], qty: 1 }); sku.value = ''; } };
  const save = btn('Зберегти', async () => {
    save.disabled = true;
    const ok = await change({
      id: o.id, note: inputs.note.value, ttn: inputs.ttn.value,
      edit: {
        customer: { surname: inputs.surname.value, name: inputs.name.value, middle: inputs.middle.value, phone: inputs.phone.value },
        delivery: { way: o.delivery.way || 'Нова пошта', city: inputs.city.value, post: inputs.post.value },
        pay: inputs.pay.value, items: [...rows.children].map((r) => r.item()),
      },
    });
    if (ok) dlg.close(); else save.disabled = false;
  });
  dlg.replaceChildren(
    el('h2', 'Замовлення № ' + o.id),
    pair(field('surname', 'Прізвище', o.customer.surname), field('name', 'Ім’я', o.customer.name)),
    pair(field('middle', 'По батькові', o.customer.middle), field('phone', 'Телефон', o.customer.phone)),
    pair(field('city', 'Місто', o.delivery.city), field('post', 'Відділення', o.delivery.post)),
    pair(field('pay', 'Оплата', o.pay), field('ttn', 'ТТН', o.ttn)),
    el('label', 'Товари (кількість, ціна за штуку)'), rows, sku, opts,
    field('note', 'Нотатка (бачите тільки ви)', o.note, true),
    el('p'), save, ' ', btn('Скасувати', () => dlg.close(), 'alt'),
  );
  dlg.showModal();
}

// Вкладки
function tab(name) {
  for (const t of ['orders', 'goods']) { $('p-' + t).hidden = t !== name; $('t-' + t).classList.toggle('on', t === name); }
  if (name === 'goods') loadGoods();
}
$('t-orders').onclick = () => tab('orders');
$('t-goods').onclick = () => tab('goods');

async function loadGoods() {
  try { catalog = await api('catalog'); } catch (e) { alert(e.message); return; }
  $('goods').replaceChildren(...catalog.map(goodRow));
  findGoods();
}
function findGoods() {
  const q = $('gsearch').value.trim().toLowerCase();
  let n = 0;
  for (const r of $('goods').children) { r.hidden = !!q && !r.dataset.q.includes(q); if (!r.hidden) n++; }
  $('gcount').textContent = '(' + n + ')';
}
function goodRow(p) {
  const row = el('div', '', 'good'), im = el('img'), info = el('div'), msg = el('small');
  row.dataset.q = (p.sku + ' ' + p.name).toLowerCase();
  im.src = '/img/' + p.i + '.jpg'; im.alt = ''; im.loading = 'lazy';
  info.append(el('p', p.name), el('small', 'Артикул: ' + p.sku));
  const num = (label, value) => {
    const w = el('label', label), i = el('input');
    i.type = 'number'; i.min = 0; i.step = 1; i.inputMode = 'numeric'; i.value = value || '';
    w.append(i); return [w, i];
  };
  const [ow, old] = num('Стара ціна', p.old), [nw, price] = num('Нова ціна', p.price);
  const reset = btn('Як було', () => put({ sku: p.sku, reset: true }), 'alt');
  reset.hidden = !p.changed;
  const save = btn('Зберегти', () => put({ sku: p.sku, price: Number(price.value), old: Number(old.value || 0) }), 'ok');
  async function put(payload) {
    save.disabled = reset.disabled = true; msg.textContent = '';
    try {
      const r = await api('price', payload);
      old.value = r.old || ''; price.value = r.price; reset.hidden = !r.changed;
      msg.textContent = r.old && r.old <= r.price ? 'Збережено. Стара не більша за нову, тому знижка не показується.' : 'Збережено ✓';
    } catch (e) { msg.textContent = e.message; }
    save.disabled = reset.disabled = false;
  }
  for (const i of [old, price]) i.onkeydown = (e) => { if (e.key === 'Enter') save.click(); };
  const acts = el('div', '', 'gacts'); acts.append(save, reset, msg);
  row.append(im, info, ow, nw, acts);
  return row;
}
$('gsearch').oninput = findGoods;
tab('orders');

$('login').onsubmit = async (e) => {
  e.preventDefault();
  $('lerr').textContent = '';
  try { await api('login', { password: $('pass').value }); $('pass').value = ''; load(); } catch (err) { $('lerr').textContent = err.message; }
};
$('logout').onclick = async () => { await api('logout', {}).catch(() => {}); data = { orders: [], visits: {}, sold: [] }; $('orders').replaceChildren(); show(false); };
$('reload').onclick = load;
$('testpay').onclick = async () => { try { location.href = (await api('testpay', {})).url; } catch (e) { alert(e.message); } };
$('search').oninput = list;
// Нові замовлення підтягуються самі, поки не відкрите вікно редагування
setInterval(() => { if (!$('app').hidden && !$('dlg').open && !document.hidden) load(); }, 30000);
show(false);
load();
