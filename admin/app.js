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

// Таблиця замовлень
const COLS = [
  ['num', '№'], ['goods', 'Товари'], ['client', 'Клієнт · телефон'], ['sum', 'Сума'], ['sku', 'Артикул'],
  ['pay', 'Оплата'], ['status', 'Статус'], ['pack', 'Упак.'], ['ttn', 'ТТН'], ['print', 'Друк'], ['date', 'Дата'],
];
const OPTIONAL = ['sku', 'pay', 'pack', 'ttn', 'print'];
const remember = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* без пам'яті */ } };
const recall = (k) => { try { return JSON.parse(localStorage.getItem(k)) || []; } catch (e) { return []; } };
const hiddenCols = new Set(recall('adm-cols'));
const selected = new Set();
let sort = { key: 'date', down: true };
const num = (n) => Number(n).toLocaleString('uk-UA');

function shown() {
  const q = $('search').value.trim().toLowerCase();
  const value = sort.key === 'sum' ? (o) => o.total : (o) => Date.parse(o.createdAt);
  return data.orders.filter((o) => (!filter || o.status === filter)
    && (!q || [o.id, o.customer.phone, fio(o.customer), o.ttn, ...o.items.map((x) => x.sku + ' ' + x.name)].join(' ').toLowerCase().includes(q)))
    .sort((a, b) => (value(a) - value(b)) * (sort.down ? -1 : 1));
}
function check(on, label, fn) {
  const c = el('input'); c.type = 'checkbox'; c.checked = on; c.setAttribute('aria-label', label); c.onchange = () => fn(c.checked); return c;
}
function amount(value) {
  const w = el('span', '', 'amount'); w.append(el('b', num(value)), el('i', 'грн')); return w;
}

function list() {
  const rows = shown();
  for (const id of [...selected]) if (!data.orders.some((o) => o.id === id)) selected.delete(id);
  const table = el('table', '', 'tbl ' + [...hiddenCols].map((c) => 'no-' + c).join(' '));
  const head = el('tr');
  const all = el('th', '', 'c-check');
  all.append(check(rows.length > 0 && rows.every((o) => selected.has(o.id)), 'Вибрати всі', (on) => { rows.forEach((o) => (on ? selected.add(o.id) : selected.delete(o.id))); list(); }));
  head.append(all);
  for (const [key, title] of COLS) {
    const th = el('th', '', 'c-' + key);
    if (key === 'num') {
      const f = btn('', () => { $('fbar').hidden = !$('fbar').hidden; $('cbar').hidden = true; }, 'ico i-filter' + (filter || $('search').value ? ' on' : ''));
      f.setAttribute('aria-label', 'Фільтр і пошук');
      const c = btn('', () => { $('cbar').hidden = !$('cbar').hidden; $('fbar').hidden = true; }, 'ico i-cols');
      c.setAttribute('aria-label', 'Налаштувати колонки');
      th.append(el('span', title), f, c);
    } else if (key === 'date' || key === 'sum') {
      th.append(btn(title + (sort.key === key ? (sort.down ? ' ↓' : ' ↑') : ''), () => { sort = { key, down: sort.key === key ? !sort.down : true }; list(); }, 'sortb'));
    } else th.textContent = title;
    head.append(th);
  }
  const thead = el('thead'), tbody = el('tbody');
  thead.append(head);
  tbody.append(...rows.map(orderRow));
  table.append(thead, tbody);
  const wrap = el('div', '', 'tblwrap'), left = $('orders').firstElementChild?.scrollLeft || 0;
  wrap.append(table);
  $('orders').replaceChildren(wrap, ...(rows.length ? [] : [el('p', 'Замовлень немає', 'empty')]));
  wrap.scrollLeft = left;
  bulk();
}

function orderRow(o) {
  const tr = el('tr', '', o.status);
  const td = (key, ...kids) => { const c = el('td', '', 'c-' + key); c.append(...kids); tr.append(c); return c; };
  const open = (node) => { node.classList.add('open'); node.tabIndex = 0; node.onclick = () => edit(o); node.onkeydown = (e) => { if (e.key === 'Enter') edit(o); }; return node; };
  td('check', check(selected.has(o.id), 'Вибрати № ' + o.id, (on) => { if (on) selected.add(o.id); else selected.delete(o.id); list(); }));
  open(td('num', el('span', '#' + o.id, 'mono'), el('small', o.items.length + ' поз.', 'mono')));

  const first = o.items[0], pic = el('div', '', 'pic');
  if (first && first.i !== null) { const im = el('img'); im.src = '/img/' + first.i + '.jpg'; im.alt = first.name; im.loading = 'lazy'; pic.append(im); }
  if (o.items.length > 1) pic.append(el('em', '+' + (o.items.length - 1)));
  pic.title = o.items.map((x) => x.name + ' × ' + x.qty).join('\n') || o.text || '';
  open(td('goods', pic));

  const phone = el('a', o.customer.phone || '—', 'mono phone'); if (o.customer.phone) phone.href = 'tel:' + o.customer.phone.replace(/[^\d+]/g, '');
  td('client', open(el('span', fio(o.customer) || 'після підтвердження', 'name' + (fio(o.customer) ? '' : ' dim'))), phone);

  td('sum', amount(o.total));
  td('sku', ...(o.items.length ? o.items.map((x) => el('span', x.sku + (x.qty > 1 ? ' × ' + x.qty : ''), 'mono art')) : [el('span', '—', 'dim')]));

  const paid = o.payStatus === 'success';
  const kind = paid ? ['Оплачено', 'green'] : {
    'Оплата при отриманні': ['Післяплата', 'amber'], 'Оплата картою': ['Карта', 'green'], 'Оплата на рахунок': ['Рахунок', 'blue'], 'Частинами monobank': ['Частинами', 'violet'],
  }[o.pay] || [o.pay || '—', 'blue'];
  const pill = el('span', kind[0], 'pill ' + kind[1]);
  pill.title = o.invoiceId ? (paid ? 'Оплачено ' + money(o.paid) : 'monobank: ще не оплачено') : o.pay;
  td('pay', pill);
  if (o.invoiceId && !paid) tr.querySelector('.c-pay').append(el('small', 'не оплачено'));

  const sel = el('select', '', 'pill st-' + o.status); sel.setAttribute('aria-label', 'Статус № ' + o.id);
  for (const [k, n] of Object.entries(NAMES)) { const op = el('option', n); op.value = k; op.selected = k === o.status; sel.append(op); }
  sel.onchange = () => change({ id: o.id, status: sel.value });
  td('status', sel);

  const pack = btn(o.packed ? '✓' : '', () => change({ id: o.id, packed: !o.packed }), 'pack' + (o.packed ? ' on' : ''));
  pack.setAttribute('aria-label', 'Упаковано'); pack.setAttribute('aria-pressed', String(!!o.packed));
  td('pack', pack);

  const ttn = btn(o.ttn || '', () => quick(o, 'Номер ТТН', [['ttn', 'ТТН Нової пошти', o.ttn]], 'text'), o.ttn ? 'ttn mono' : 'ico i-doc');
  ttn.setAttribute('aria-label', 'ТТН ' + (o.ttn || 'додати'));
  td('ttn', ttn);

  const pr = btn('', () => print([o]), 'ico i-print'); pr.setAttribute('aria-label', 'Друк № ' + o.id);
  td('print', pr);

  const d = new Date(o.createdAt), today = day(d) === day(new Date());
  const time = d.toLocaleTimeString('uk-UA', { timeZone: 'Europe/Kyiv', hour: '2-digit', minute: '2-digit' });
  const date = el('span', time, 'mono'); date.title = when(o.createdAt);
  td('date', date, ...(today ? [] : [el('small', day(d).slice(8) + '.' + day(d).slice(5, 7), 'mono')]));
  return tr;
}

// Маленьке вікно для ТТН
function quick(o, title, fields, type) {
  const dlg = $('dlg'), inputs = {}, form = el('form');
  form.append(el('h2', title + ' · № ' + o.id));
  for (const [key, label, value] of fields) {
    const i = el('input'); i.type = type; i.id = 'q-' + key; i.value = value ?? ''; if (type === 'number') { i.min = 0; i.step = 1; }
    const l = el('label', label); l.htmlFor = i.id; inputs[key] = i; form.append(l, i);
  }
  const save = el('button', 'Зберегти'), cancel = btn('Скасувати', () => dlg.close(), 'alt');
  form.append(el('p'), save, ' ', cancel);
  form.onsubmit = async (e) => {
    e.preventDefault(); save.disabled = true;
    const payload = { id: o.id }; for (const k in inputs) payload[k] = inputs[k].value;
    if (await change(payload)) dlg.close(); else save.disabled = false;
  };
  dlg.replaceChildren(form);
  dlg.showModal();
}

// Накладна на пакування
function print(orders) {
  $('print').replaceChildren(...orders.map((o) => {
    const s = el('section'), ul = el('ul');
    ul.append(...o.items.map((x) => el('li', x.name + ' · арт. ' + x.sku + ' · ' + x.qty + ' × ' + money(x.price))));
    s.append(el('h2', 'Kontora Systems · замовлення № ' + o.id), el('p', when(o.createdAt)),
      el('p', fio(o.customer) + ', ' + o.customer.phone), el('p', [o.delivery.way, o.delivery.city, o.delivery.post].filter(Boolean).join(', ')),
      el('p', 'Оплата: ' + (o.pay || '—')), ...(o.ttn ? [el('p', 'ТТН: ' + o.ttn)] : []), ul, el('p', 'Разом: ' + money(o.total)));
    return s;
  }));
  window.print();
}

// Дії з вибраними
function bulk() {
  const bar = $('bulk');
  bar.hidden = !selected.size;
  if (!selected.size) return;
  const picked = () => data.orders.filter((o) => selected.has(o.id));
  const sel = el('select'); sel.setAttribute('aria-label', 'Новий статус');
  for (const [k, n] of [['', 'Змінити статус…'], ...Object.entries(NAMES)]) { const op = el('option', n); op.value = k; sel.append(op); }
  sel.onchange = async () => {
    for (const o of picked()) { try { await api('order', { id: o.id, status: sel.value }); } catch (e) { alert(e.message); break; } }
    selected.clear(); load();
  };
  bar.replaceChildren(el('b', 'Вибрано: ' + selected.size), sel, btn('Друк', () => print(picked()), 'alt'), btn('Зняти вибір', () => { selected.clear(); list(); }, 'alt'));
}

function columns() {
  $('cbar').replaceChildren(...COLS.filter(([k]) => OPTIONAL.includes(k)).map(([key, title]) => {
    const l = el('label');
    l.append(check(!hiddenCols.has(key), title, (on) => { if (on) hiddenCols.delete(key); else hiddenCols.add(key); remember('adm-cols', [...hiddenCols]); list(); }), el('span', title));
    return l;
  }));
}
columns();

async function edit(o) {
  const remove = () => { if (confirm('Видалити замовлення № ' + o.id + ' назавжди?')) { $('dlg').close(); change({ id: o.id, remove: true }); } };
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
    el('p'), save, ' ', btn('Скасувати', () => dlg.close(), 'alt'), ' ', btn('Видалити замовлення', remove, 'no'),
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
  const at = catalog[0] && catalog[0].stockAt;
  $('stockmsg').textContent = at ? 'Залишки станом на ' + when(at) : 'Залишки ще не завантажені';
  findGoods();
}
function findGoods() {
  const q = $('gsearch').value.trim().toLowerCase();
  let n = 0;
  for (const r of $('goods').children) { r.hidden = !!q && !r.dataset.q.includes(q); if (!r.hidden) n++; }
  $('gcount').textContent = '(' + n + ')';
  allLabel();
}
// Вибрані галочками товари; якщо нічого не вибрано, масова дія йде на всі знайдені
const picked = new Set();
const visibleRows = () => [...$('goods').children].filter((r) => !r.hidden);
const targets = () => (picked.size ? [...picked] : visibleRows().map((r) => r.dataset.sku));
function allLabel() {
  const rows = visibleRows(), n = targets().length;
  const kind = picked.size ? 'вибраних' : $('gsearch').value.trim() ? 'знайдених' : 'всіх';
  $('allname').textContent = 'Підняти на ' + kind + ' (' + n + ')';
  $('allgo').disabled = !n;
  $('allclear').hidden = !picked.size;
  $('gall').checked = rows.length > 0 && rows.every((r) => picked.has(r.dataset.sku));
}
function tick(sku, on) { if (on) picked.add(sku); else picked.delete(sku); }
$('gall').onchange = () => { for (const r of visibleRows()) { tick(r.dataset.sku, $('gall').checked); r.firstElementChild.checked = $('gall').checked; } allLabel(); };
$('allclear').onclick = () => { picked.clear(); for (const r of $('goods').children) r.firstElementChild.checked = false; allLabel(); };

// Залишки: файл читається тут, у браузері, на сервер ідуть лише артикул і кількість
function parseCsv(text) {
  const sep = text.slice(0, text.indexOf('\n')).split(';').length > 1 ? ';' : ',';
  const rows = [[]];
  let v = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) { if (ch !== '"') v += ch; else if (text[i + 1] === '"') { v += '"'; i++; } else quoted = false; }
    else if (ch === '"') quoted = true;
    else if (ch === sep) { rows.at(-1).push(v); v = ''; }
    else if (ch === '\n') { rows.at(-1).push(v); v = ''; rows.push([]); }
    else if (ch !== '\r') v += ch;
  }
  rows.at(-1).push(v);
  return rows;
}
const skuKey = (s) => String(s).replace(/\s/g, '').toUpperCase().replace(/[АВЕКМНОРСТХ]/g, (c) => 'ABEKMHOPCTX'['АВЕКМНОРСТХ'.indexOf(c)]);
$('stockbtn').onclick = () => $('stockfile').click();
$('stockfile').onchange = async () => {
  const file = $('stockfile').files[0];
  $('stockfile').value = '';
  if (!file) return;
  try {
    const [head, ...rows] = parseCsv((await file.text()).replace(/^\ufeff/, ''));
    const si = head.findIndex((h) => h.trim().toLowerCase() === 'sku'), qi = head.findIndex((h) => h.trim().toLowerCase() === 'qty');
    if (si < 0 || qi < 0) throw new Error('У файлі мають бути колонки sku та qty');
    const found = new Map();
    for (const r of rows) {
      const n = Number(String(r[qi] ?? '').replace(',', '.'));
      if (r[si] && r[qi] !== '' && Number.isFinite(n)) found.set(skuKey(r[si]), Math.round(n));
    }
    const qty = {};
    for (const p of catalog) if (found.has(skuKey(p.sku))) qty[p.sku] = found.get(skuKey(p.sku));
    const r = await api('stock', { qty });
    await loadGoods();
    $('stockmsg').textContent = 'Оновлено залишки: ' + r.count + ' з ' + catalog.length + ' товарів ✓';
  } catch (e) { $('stockmsg').textContent = e.message; }
};

function goodRow(p) {
  const row = el('div', '', 'good'), im = el('img'), info = el('div'), msg = el('small');
  row.dataset.q = (p.sku + ' ' + p.name).toLowerCase();
  row.dataset.sku = p.sku;
  im.src = '/img/' + p.i + '.jpg'; im.alt = ''; im.loading = 'lazy';
  const title = el('p', p.name); title.title = p.name;
  info.append(title, el('small', 'Артикул: ' + p.sku));
  const num = (label, value) => {
    const w = el('label', label), i = el('input');
    i.type = 'number'; i.min = 0; i.step = 1; i.inputMode = 'numeric'; i.value = value || '';
    w.append(i); return [w, i];
  };
  const [ow, old] = num('Стара ціна', p.old), [nw, price] = num('Нова ціна', p.price);
  const reset = btn('↺', () => put({ sku: p.sku, reset: true }), 'alt undo');
  reset.title = 'Повернути ціну з каталогу'; reset.setAttribute('aria-label', reset.title);
  reset.hidden = !p.changed;
  const save = btn('OK', () => put({ sku: p.sku, price: Number(price.value), old: Number(old.value || 0) }), 'round');
  save.setAttribute('aria-label', 'Зберегти ціну');
  // Підняти обидві ціни на відсоток. Рахуємо від збережених цін, щоб повторний вибір не накручував двічі.
  let base = { price: p.price, old: p.old };
  const pw = el('label', 'Підняти на'), pct = el('select');
  for (const n of [0, 1, 2, 3, 5]) { const op = el('option', n ? '+' + n + '%' : '—'); op.value = n; pct.append(op); }
  pw.append(pct);
  const dirty = () => { save.classList.remove('saved'); save.classList.add('dirty'); save.textContent = 'OK'; };
  pct.onchange = () => {
    const up = (v) => Math.round(v * (100 + Number(pct.value)) / 100);
    price.value = up(base.price); old.value = base.old ? up(base.old) : '';
    if (pct.value === '0') { save.classList.remove('dirty'); } else dirty();
  };
  async function put(payload) {
    save.disabled = reset.disabled = pct.disabled = true; msg.textContent = ''; save.classList.remove('saved');
    try {
      const r = await api('price', payload);
      base = { price: r.price, old: r.old }; pct.value = '0';
      old.value = r.old || ''; price.value = r.price; reset.hidden = !r.changed;
      save.classList.remove('dirty'); save.classList.add('saved'); save.textContent = '✓';
      msg.textContent = r.old && r.old <= r.price ? 'Стара не більша за нову, тому знижка не показується.' : '';
    } catch (e) { msg.textContent = e.message; }
    save.disabled = reset.disabled = pct.disabled = false;
  }
  for (const i of [old, price]) {
    i.onkeydown = (e) => { if (e.key === 'Enter') save.click(); };
    i.oninput = () => { pct.value = '0'; dirty(); };
  }
  const acts = el('div', '', 'gacts'); acts.append(save, reset, msg);
  const box = check(picked.has(p.sku), 'Вибрати ' + p.sku, (on) => { tick(p.sku, on); allLabel(); });
  const stock = el('div', '', 'qty' + (p.qty === null ? ' none' : p.qty > 0 ? '' : ' zero'));
  stock.append(el('small', 'Склад'), el('b', p.qty === null ? '—' : p.qty + ' шт.'));
  row.append(box, im, info, stock, ow, nw, pw, acts);
  return row;
}
$('gsearch').oninput = findGoods;

// Масова зміна цін: на всіх товарах або тільки на знайдених пошуком
let undo = null;
async function applyAll(payload, done) {
  $('allgo').disabled = $('allundo').disabled = true;
  $('allmsg').textContent = 'Зберігаю…';
  try {
    const r = await api('prices', payload);
    undo = payload.restore ? null : r.before;
    await loadGoods();
    $('allmsg').textContent = done + ' (товарів: ' + r.count + ') ✓';
  } catch (e) { $('allmsg').textContent = e.message; await loadGoods(); }
  $('allundo').hidden = !undo;
  $('allgo').disabled = $('allundo').disabled = false;
}
$('allgo').onclick = () => {
  const skus = targets();
  const percent = Number($('allpct').value), dlg = $('dlg');
  dlg.replaceChildren(
    el('h2', 'Підняти ціни на ' + percent + '%?'),
    el('p', 'Товарів: ' + skus.length + '. Зміняться і нова, і стара ціна.'),
    btn('OK', () => { dlg.close(); applyAll({ percent, skus }, 'Ціни піднято'); }, 'ok'), ' ',
    btn('Скасувати', () => dlg.close(), 'alt'),
  );
  dlg.showModal();
};
$('allundo').onclick = () => applyAll({ restore: undo }, 'Ціни повернуто');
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
