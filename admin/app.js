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

function card(title, value, note, tone, unit) {
  const c = el('div', '', 'card ' + tone);
  const big = el('b', value);
  if (unit) big.append(el('i', unit));
  c.append(el('span', title), big, el('small', note || ''));
  return c;
}

// Статистика за вибраний період (дати за київським часом, «по» включно)
const addDays = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const PRESETS = [['Сьогодні', 1], ['7 днів', 7], ['14 днів', 14], ['30 днів', 30], ['Весь час', 0]];
let period = { days: 14, from: '', to: '' };
function range() {
  const today = day(new Date());
  if (period.days === null) return [period.from <= period.to ? period.from : period.to, period.from <= period.to ? period.to : period.from];
  if (period.days) return [addDays(today, 1 - period.days), today];
  const first = [...data.orders.map((o) => day(new Date(o.createdAt))), ...Object.keys(data.visits)].sort()[0];
  return [first || today, today];
}
function stats() {
  const [from, to] = range();
  $('calbtn').textContent = full(from) + ' — ' + full(to);
  $('calbtn').classList.toggle('on', period.days === null);
  $('presets').replaceChildren(...PRESETS.map(([n, d]) => btn(n, () => { period = { days: d }; closeCal(); stats(); }, period.days === d ? 'on' : '')));
  const inside = (d) => d >= from && d <= to;
  const orders = data.orders.map((o) => ({ o, d: day(new Date(o.createdAt)) })).filter((x) => inside(x.d));
  const sold = orders.filter((x) => data.sold.includes(x.o.status)).map((x) => x.o);
  const revenue = sold.reduce((s, o) => s + o.total, 0);
  const clients = new Set(orders.map((x) => x.o.customer.phone.replace(/\D/g, '')).filter(Boolean));
  const views = Object.entries(data.visits).reduce((s, [d, n]) => s + (inside(d) ? n : 0), 0);
  const noTtn = orders.filter((x) => ['new', 'accepted'].includes(x.o.status) && !x.o.ttn).length;
  $('cards').replaceChildren(
    card('Замовлення', num(orders.length), 'в обробці: ' + orders.filter((x) => x.o.status === 'new').length, 't-violet'),
    card('Без ТТН', num(noTtn), 'нові та прийняті', 't-red'),
    card('Продажі', num(sold.length), 'прийняті, в дорозі, виконані', 't-blue'),
    card('Виручка', num(revenue), 'з продажів', 't-green', 'грн'),
    card('Середній чек', num(sold.length ? Math.round(revenue / sold.length) : 0), 'на один продаж', 't-pink', 'грн'),
    card('Клієнти', num(clients.size), 'за номерами телефонів', 't-gold'),
    card('Перегляди сайту', num(views), 'за вибраний період', 't-blue'),
  );
}

// Календар «Свій діапазон»: перший клік — початок, другий — кінець
const MONTHS = ['Січень', 'Лютий', 'Березень', 'Квітень', 'Травень', 'Червень', 'Липень', 'Серпень', 'Вересень', 'Жовтень', 'Листопад', 'Грудень'];
const full = (d) => (d ? d.slice(8) + '.' + d.slice(5, 7) + '.' + d.slice(0, 4) : '—');
let draft = null;
function closeCal() { $('cal').hidden = true; $('calbtn').setAttribute('aria-expanded', 'false'); }
function moveMonth(n) {
  const [y, m] = draft.month.split('-').map(Number);
  draft.month = new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
  drawCal();
}
function pickDay(d) {
  if (!draft.from || draft.to) { draft.from = d; draft.to = ''; }
  else if (d < draft.from) { draft.to = draft.from; draft.from = d; }
  else draft.to = d;
  drawCal();
}
function drawCal() {
  const [y, m] = draft.month.split('-').map(Number), end = draft.to || draft.from;
  const line = (label, v) => { const s = el('span', label + ' '); s.append(el('b', full(v))); return s; };
  const dates = el('div', '', 'caldates'); dates.append(line('Від:', draft.from), line('До:', draft.to));
  const head = el('div', '', 'calhead');
  const prev = btn('‹', () => moveMonth(-1), 'nav'), next = btn('›', () => moveMonth(1), 'nav');
  prev.setAttribute('aria-label', 'Попередній місяць'); next.setAttribute('aria-label', 'Наступний місяць');
  head.append(el('b', MONTHS[m - 1] + ' ' + y), prev, next);
  const grid = el('div', '', 'calgrid');
  grid.append(...['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд'].map((n) => el('i', n)));
  const skip = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7, days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  for (let k = 0; k < skip; k++) grid.append(el('span'));
  for (let n = 1; n <= days; n++) {
    const d = draft.month + '-' + String(n).padStart(2, '0');
    const edge = d === draft.from || d === draft.to, mid = d > draft.from && d < end;
    const cell = btn(String(n), () => pickDay(d), 'day' + (edge ? ' edge' : mid ? ' mid' : ''));
    cell.setAttribute('aria-label', full(d)); cell.setAttribute('aria-pressed', String(edge || mid));
    grid.append(cell);
  }
  const box = el('div', '', 'calbox'); box.append(head, grid);
  const acts = el('div', '', 'calacts');
  const apply = btn('✓ Застосувати', () => { period = { days: null, from: draft.from, to: draft.to || draft.from }; closeCal(); stats(); }, 'alt');
  apply.disabled = !draft.from;
  acts.append(btn('Скасувати', closeCal, 'alt'), apply);
  $('cal').replaceChildren(el('h3', 'Свій діапазон'), dates, box, acts);
}
$('calbtn').onclick = () => {
  if (!$('cal').hidden) return closeCal();
  const [from, to] = range();
  draft = { from, to, month: to.slice(0, 7) };
  drawCal();
  $('cal').hidden = false; $('calbtn').setAttribute('aria-expanded', 'true');
};
// клік повз календар або Esc закриває його (composedPath, бо кнопки всередині перемальовуються)
document.addEventListener('click', (e) => { if (!e.composedPath().includes($('cal').parentNode)) closeCal(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeCal(); });

function render() {
  $('warn').hidden = data.storage === 'db';
  $('warn').dataset.on = data.storage === 'db' ? '' : '1';
  $('warn').textContent = 'База даних не підключена: замовлення зберігаються тимчасово і зникнуть після перезапуску сервера. Додайте в Render змінну DATABASE_URL.';
  stats();
  $('filters').replaceChildren(...[['', 'Усі'], ...Object.entries(NAMES)].map(([k, n]) => {
    const count = k ? data.orders.filter((o) => o.status === k).length : data.orders.length;
    return btn(n + ' (' + count + ')', () => { filter = k; render(); }, 'alt chip' + (filter === k ? ' on' : ''));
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

  td('sum', amount(o.total), ...(o.discount ? [el('small', (o.promo ? o.promo : 'подарунок') + ' −' + o.discount + '%')] : []), ...(o.gift ? [el('small', '🎁 ' + o.gift)] : []));
  td('sku', ...(o.items.length ? o.items.map((x) => el('span', x.sku + (x.qty > 1 ? ' × ' + x.qty : ''), 'mono art')) : [el('span', '—', 'dim')]));

  const paid = o.payStatus === 'success';
  const kind = paid ? ['Оплачено', 'green'] : {
    'Оплата при отриманні': ['Післяплата', 'amber'], 'Оплата monobank': ['monobank', 'green'], 'Оплата картою': ['Карта', 'green'], 'Оплата на рахунок': ['Рахунок', 'blue'], 'Частинами monobank': ['Частинами', 'violet'],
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
      el('p', 'Оплата: ' + (o.pay || '—')), ...(o.ttn ? [el('p', 'ТТН: ' + o.ttn)] : []), ul, ...(o.gift ? [el('p', 'Покласти подарунок: ' + o.gift)] : []), el('p', 'Разом: ' + money(o.total) + (o.discount ? ' (зі знижкою ' + o.discount + '%)' : '')));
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
  for (const t of ['orders', 'goods', 'promo', 'boxes']) { $('p-' + t).hidden = t !== name; $('t-' + t).classList.toggle('on', t === name); }
  if (name === 'goods') loadGoods();
  if (name === 'promo') loadPromos();
  if (name === 'boxes') loadBoxes();
}
$('t-promo').onclick = () => tab('promo');
$('t-boxes').onclick = () => tab('boxes');

// Коробки: кількість і відсоток, період, скільки роздано
const dmy = (v) => v.split('-').reverse().join('.');
function boxSum() {
  let n = 0;
  for (const r of $('bgroups').children) n += Number(r.querySelector('.bx-count').value) || 0;
  $('bx-sum').textContent = 'Всього коробок: ' + n;
}
function boxRow(count, percent) {
  const row = el('div', '', 'bgroup');
  const field = (title, cls, value, max) => {
    const l = el('label', title), i = el('input', '', cls);
    i.type = 'number'; i.min = 1; i.max = max; i.value = value; i.required = true; i.oninput = boxSum; l.append(i); return l;
  };
  // що в коробці: знижка у відсотках або свій напис
  const kind = el('select', '', 'bx-kind');
  for (const [v, t] of [['pct', 'Знижка, %'], ['text', 'Свій подарунок']]) { const o = el('option', t); o.value = v; kind.append(o); }
  const kl = el('label', 'Що в коробці'); kl.append(kind);
  const tl = el('label', 'Ваш напис', 'wide'), text = el('input', '', 'bx-text');
  text.maxLength = 120; text.placeholder = 'напр. Безкоштовна доставка'; tl.append(text); tl.hidden = true;
  const nl = el('label', '', 'tick wide'), next = el('input', '', 'bx-next');
  next.type = 'checkbox'; nl.append(next, 'Спрацює на наступну покупку');
  const del = btn('✕', () => { if ($('bgroups').children.length > 1) { row.remove(); boxSum(); } }, 'alt');
  del.title = 'Прибрати';
  const pl = field('Знижка, %', 'bx-pct', percent, 50);
  kind.onchange = () => {
    const own = kind.value === 'text';
    tl.hidden = !own; pl.hidden = own; text.required = own; pl.querySelector('input').required = !own;
  };
  row.append(field('Скільки коробок', 'bx-count', count, 2000), kl, del, pl, tl, nl);
  $('bgroups').append(row);
  boxSum();
}
boxRow(20, 3);
$('bx-add').onclick = () => boxRow(5, 5);
$('bx-from').value = new Date().toLocaleDateString('en-CA');
$('bx-to').value = new Date(Date.now() + 13 * 864e5).toLocaleDateString('en-CA');
$('bform').onsubmit = async (e) => {
  e.preventDefault();
  const groups = [...$('bgroups').children].map((r) => {
    const own = r.querySelector('.bx-kind').value === 'text';
    return { count: Number(r.querySelector('.bx-count').value), percent: own ? 0 : Number(r.querySelector('.bx-pct').value), label: own ? r.querySelector('.bx-text').value.trim() : '', next: r.querySelector('.bx-next').checked };
  });
  try {
    const r = await api('campaign', { from: $('bx-from').value, to: $('bx-to').value, groups, spread: $('bx-spread').checked, newOnly: $('bx-new').checked });
    $('bx-msg').textContent = 'Запущено коробок: ' + r.count;
    loadBoxes();
  } catch (err) { $('bx-msg').textContent = err.message; }
};
async function loadBoxes() {
  let all;
  try { all = await api('campaigns'); } catch (e) { alert(e.message); return; }
  const today = new Date().toLocaleDateString('en-CA');
  $('campaigns').replaceChildren(...all.map((c) => {
    const state = c.stopped ? 'зупинено' : c.to < today ? 'завершено' : c.given >= c.total ? 'усі роздано' : c.from > today ? 'заплановано' : 'діє';
    const card = el('div', '', 'camp' + (state === 'діє' || state === 'заплановано' ? '' : ' over'));
    const top = el('div', '', 'ctop');
    top.append(el('b', dmy(c.from) + ' — ' + dmy(c.to)), el('span', state, 'pill ' + (state === 'діє' ? 'green' : 'blue')));
    const nums = el('div', '', 'cnums');
    for (const [title, n] of [['Всього', c.total], ['Роздано', c.given], ['Використано в замовленнях', c.used], ['Залишилось', c.total - c.given]]) {
      const x = el('div'); x.append(el('span', title), el('b', String(n))); nums.append(x);
    }
    card.append(top, nums, el('small', c.groups.map((g) => (g.label || '−' + g.percent + '%') + (g.next ? ' (на наступну покупку)' : '') + ': роздано ' + g.given + ' з ' + g.count).join(' · ')),
      el('small', (c.spread ? 'рівномірно по днях' : 'без обмеження на день') + ', ' + (c.newOnly ? 'тільки новим покупцям' : 'усім покупцям')));
    if (state === 'діє' || state === 'заплановано') {
      card.append(btn('Зупинити', async () => {
        if (!confirm('Зупинити роздачу? Уже отримані знижки лишаться чинними.')) return;
        try { await api('campaign', { stop: c.id }); } catch (e) { alert(e.message); }
        loadBoxes();
      }, 'no'));
    }
    return card;
  }));
  if (!all.length) $('campaigns').replaceChildren(el('p', 'Коробки ще не запускались.', 'empty'));
}

// Промокоди: створити, скопіювати, видалити
async function loadPromos() {
  let all;
  try { all = await api('promos'); } catch (e) { alert(e.message); return; }
  const today = new Date().toLocaleDateString('en-CA');
  $('promos').replaceChildren(...all.map((p) => {
    const row = el('div', '', 'prow');
    const over = p.used >= p.uses ? 'використаний' : p.expires && p.expires < today ? 'прострочений' : '';
    if (over) row.classList.add('over');
    const copy = btn('Копіювати', async () => {
      try { await navigator.clipboard.writeText(p.code); copy.textContent = 'Скопійовано'; } catch (e) { copy.textContent = p.code; }
    }, 'alt');
    const del = btn('Видалити', async () => {
      if (!confirm('Видалити код ' + p.code + '?')) return;
      try { await api('promo', { remove: p.code }); } catch (e) { alert(e.message); }
      loadPromos();
    }, 'no');
    row.append(el('b', p.code, 'mono'), el('span', '−' + p.percent + '%'), el('span', 'використано ' + p.used + ' з ' + p.uses),
      el('span', over || (p.expires ? 'до ' + p.expires.split('-').reverse().join('.') : 'без терміну')), el('small', p.note), copy, del);
    return row;
  }));
  if (!all.length) $('promos').replaceChildren(el('p', 'Ще немає жодного коду.', 'empty'));
}
$('pform').onsubmit = async (e) => {
  e.preventDefault();
  const v = (id) => $('pr-' + id).value;
  try {
    const p = await api('promo', { percent: Number(v('percent')), uses: Number(v('uses')), expires: v('expires'), code: v('code'), note: v('note') });
    $('pr-msg').textContent = 'Створено код ' + p.code;
    $('pr-code').value = $('pr-note').value = '';
    loadPromos();
  } catch (err) { $('pr-msg').textContent = err.message; }
};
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
  allLabel();
}
// Вибрані галочками товари; якщо нічого не вибрано, масова дія йде на всі знайдені
const picked = new Set();
const visibleRows = () => [...$('goods').children].filter((r) => !r.hidden);
const targets = () => (picked.size ? [...picked] : visibleRows().map((r) => r.dataset.sku));
function allLabel() {
  const rows = visibleRows(), n = targets().length;
  const kind = picked.size ? 'вибраних' : $('gsearch').value.trim() ? 'знайдених' : 'всіх';
  $('allname').textContent = 'Ціни на ' + kind + ' (' + n + ')';
  $('allgo').disabled = $('alldown').disabled = !n;
  $('allclear').hidden = !picked.size;
  $('gall').checked = rows.length > 0 && rows.every((r) => picked.has(r.dataset.sku));
}
function tick(sku, on) { if (on) picked.add(sku); else picked.delete(sku); }
$('gall').onchange = () => { for (const r of visibleRows()) { tick(r.dataset.sku, $('gall').checked); r.firstElementChild.checked = $('gall').checked; } allLabel(); };
$('allclear').onclick = () => { picked.clear(); for (const r of $('goods').children) r.firstElementChild.checked = false; allLabel(); };

// Фото стискається тут, у браузері: квадрат на білому тлі, як у решти каталогу
async function squarePhoto(file) {
  const bmp = await createImageBitmap(file);
  const side = Math.min(1000, Math.max(bmp.width, bmp.height)), k = side * 0.94 / Math.max(bmp.width, bmp.height);
  const c = el('canvas'); c.width = c.height = side;
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, side, side);
  g.drawImage(bmp, (side - bmp.width * k) / 2, (side - bmp.height * k) / 2, bmp.width * k, bmp.height * k);
  return c.toDataURL('image/jpeg', 0.85);
}

// Вікно «Редагувати товар»: назва, опис, фото
async function editProduct(sku) {
  let p;
  try { p = await api('product?sku=' + encodeURIComponent(sku)); } catch (e) { alert(e.message); return; }
  const dlg = $('dlg'), err = el('p', '', 'derr');
  const name = el('input'); name.id = 'e-name'; name.value = p.name; name.maxLength = 200;
  const desc = el('textarea'); desc.id = 'e-desc'; desc.value = p.desc; desc.rows = 12; desc.maxLength = 10000;
  const img = el('img', '', 'ephoto'); img.src = '/img/' + p.i + '.jpg'; if (p.v) img.src += '?v=' + p.v; img.alt = 'Фото товару';
  const file = el('input'); file.type = 'file'; file.accept = 'image/*'; file.hidden = true; file.id = 'e-file';
  let photo;
  file.onchange = async () => {
    if (!file.files[0]) return;
    try { photo = await squarePhoto(file.files[0]); img.src = photo; err.textContent = ''; }
    catch (e) { err.textContent = 'Цей файл не відкривається. Виберіть JPG або PNG.'; }
  };
  const label = (text, forId) => { const l = el('label', text); l.htmlFor = forId; return l; };
  const done = async () => { dlg.close(); await loadGoods(); };
  const save = btn('Зберегти', async () => {
    save.disabled = true; err.textContent = '';
    try {
      if (name.value.trim() !== p.name) await api('price', { sku, name: name.value });
      const d = { sku };
      if (desc.value !== p.desc) d.desc = desc.value;
      if (photo) d.photo = photo;
      if (Object.keys(d).length > 1) await api('product', d);
      await done();
    } catch (e) { err.textContent = e.message; save.disabled = false; }
  }, 'ok');
  const back = btn('Повернути оригінальні фото й опис', async () => {
    try { await api('product', { sku, reset: true }); await done(); } catch (e) { err.textContent = e.message; }
  }, 'alt');
  back.hidden = !p.own;
  dlg.replaceChildren(
    el('h2', 'Редагувати товар · ' + p.sku), img, el('br'), btn('Змінити фото', () => file.click(), 'alt'), file,
    label('Назва товару', 'e-name'), name, label('Опис', 'e-desc'), desc, err,
    save, ' ', btn('Скасувати', () => dlg.close(), 'alt'), ' ', back,
  );
  dlg.showModal();
}

function goodRow(p) {
  const row = el('div', '', 'good'), im = el('img'), msg = el('small');
  let base = { ...p };
  const index = () => { row.dataset.q = (p.sku + ' ' + base.name).toLowerCase(); };
  row.dataset.sku = p.sku;
  index();
  im.src = '/img/' + p.i + '.jpg'; if (p.v) im.src += '?v=' + p.v; im.alt = ''; im.loading = 'lazy';
  const cell = (label, value, type) => {
    const i = el('input');
    i.type = type; i.value = value ?? ''; i.setAttribute('aria-label', label + ', ' + p.sku);
    if (type === 'number') { i.min = 0; i.step = 1; i.inputMode = 'numeric'; } else i.maxLength = 200;
    return i;
  };
  const name = cell('Назва товару', p.name, 'text');
  const old = cell('Стара ціна', p.old || '', 'number'), price = cell('Нова ціна', p.price, 'number');
  name.className = 'gname'; name.title = p.name;
  const reset = btn('↺', () => put({ sku: p.sku, reset: true }), 'alt undo');
  reset.title = 'Повернути назву й ціну з каталогу'; reset.setAttribute('aria-label', reset.title);
  reset.hidden = !p.changed;
  // відправляємо тільки те, що справді змінили
  const edits = () => {
    const d = { sku: p.sku };
    if (name.value.trim() !== base.name) d.name = name.value;
    if (Number(price.value) !== base.price || Number(old.value || 0) !== base.old) { d.price = Number(price.value); d.old = Number(old.value || 0); }
    return d;
  };
  const save = btn('OK', () => put(edits()), 'round');
  save.setAttribute('aria-label', 'Зберегти');
  // Підняти або знизити обидві ціни на відсоток. Рахуємо від збережених цін, щоб повторний вибір не накручував двічі.
  const pct = el('select'); pct.setAttribute('aria-label', 'Змінити на відсоток, ' + p.sku);
  for (const n of [0, 1, 2, 3, 5, -1, -2, -3, -5]) { const op = el('option', n ? (n > 0 ? '+' : '−') + Math.abs(n) + '%' : '—'); op.value = n; pct.append(op); }
  const dirty = () => { save.classList.remove('saved'); save.classList.add('dirty'); save.textContent = 'OK'; };
  pct.onchange = () => {
    const up = (v) => Math.round(v * (100 + Number(pct.value)) / 100);
    price.value = up(base.price); old.value = base.old ? up(base.old) : '';
    if (pct.value === '0') save.classList.remove('dirty'); else dirty();
  };
  async function put(payload) {
    save.disabled = reset.disabled = pct.disabled = true; msg.textContent = ''; save.classList.remove('saved');
    try {
      const r = await api('price', payload);
      base = { ...base, ...r }; pct.value = '0';
      name.value = name.title = r.name; old.value = r.old || ''; price.value = r.price; reset.hidden = !r.changed;
      index();
      save.classList.remove('dirty'); save.classList.add('saved'); save.textContent = '✓';
      msg.textContent = r.old && r.old <= r.price ? 'Знижка не показується' : '';
    } catch (e) { msg.textContent = e.message; }
    save.disabled = reset.disabled = pct.disabled = false;
  }
  for (const i of [name, old, price]) {
    i.onkeydown = (e) => { if (e.key === 'Enter') save.click(); };
    i.oninput = () => { if (i === old || i === price) pct.value = '0'; dirty(); };
  }
  const acts = el('div', '', 'gacts'); const more = btn('✎ Редагувати', () => editProduct(p.sku), 'alt more');
  acts.append(save, reset, more, msg);
  const box = check(picked.has(p.sku), 'Вибрати ' + p.sku, (on) => { tick(p.sku, on); allLabel(); });
  pct.className = 'pill';
  const uah = (input, cls) => { const w = el('span', '', cls); w.append(input, el('i', 'грн')); return w; };
  row.append(box, im, name, el('span', p.sku, 'gsku'), uah(old, 'gprice was'), uah(price, 'gprice'), pct, acts);
  return row;
}
$('gsearch').oninput = findGoods;

// Масова зміна цін: на всіх товарах або тільки на знайдених пошуком
let undo = null;
async function applyAll(payload, done) {
  $('allgo').disabled = $('alldown').disabled = $('allundo').disabled = true;
  $('allmsg').textContent = 'Зберігаю…';
  try {
    const r = await api('prices', payload);
    undo = payload.restore ? null : r.before;
    await loadGoods();
    $('allmsg').textContent = done + ' (товарів: ' + r.count + ') ✓';
  } catch (e) { $('allmsg').textContent = e.message; await loadGoods(); }
  $('allundo').hidden = !undo;
  $('allgo').disabled = $('alldown').disabled = $('allundo').disabled = false;
}
function changeAll(sign) {
  const skus = targets(), n = Number($('allpct').value), dlg = $('dlg');
  const verb = sign > 0 ? 'Підняти' : 'Знизити';
  dlg.replaceChildren(
    el('h2', verb + ' ціни на ' + n + '%?'),
    el('p', 'Товарів: ' + skus.length + '. Зміняться і нова, і стара ціна.'),
    btn('OK', () => { dlg.close(); applyAll({ percent: sign * n, skus }, sign > 0 ? 'Ціни піднято' : 'Ціни знижено'); }, 'ok'), ' ',
    btn('Скасувати', () => dlg.close(), 'alt'),
  );
  dlg.showModal();
}
$('allgo').onclick = () => changeAll(1);
$('alldown').onclick = () => changeAll(-1);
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
