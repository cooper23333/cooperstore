// Зберігання замовлень і переглядів. З DATABASE_URL — у Postgres, без неї — у файлі data.json
// (файл на безкоштовному Render зникає після перезапуску, тому це лише запасний варіант).
const fs = require('fs');
const path = require('path');

const URL_DB = process.env.DATABASE_URL;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv' }).format(new Date());

function fileStore() {
  const file = process.env.DATA_FILE || path.join(__dirname, 'data.json');
  let db = { seq: 1000, orders: [], visits: {}, prices: {}, payments: {} };
  try { db = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { /* перший запуск */ }
  const save = () => fs.writeFileSync(file, JSON.stringify(db));
  return {
    kind: 'file',
    async add(o) { o.id = ++db.seq; db.orders.push(o); save(); return o; },
    async get(id) { return db.orders.find((o) => o.id === id) || null; },
    async list() { return [...db.orders].reverse(); },
    async put(o) { db.orders[db.orders.findIndex((x) => x.id === o.id)] = o; save(); },
    async remove(id) { db.orders = db.orders.filter((o) => o.id !== id); save(); },
    async visit() { const d = today(); db.visits[d] = (db.visits[d] || 0) + 1; save(); },
    async visits() { return db.visits; },
    async prices() { return { ...db.prices }; },
    async stock() { return db.stock || null; },
    async setStock(v) { db.stock = v; save(); },
    async putPayment(p) { db.payments = db.payments || {}; db.payments[p.invoiceId] = p; save(); },
    async payment(invoiceId) { return (db.payments || {})[invoiceId] || null; },
    async setPrice(sku, v) { db.prices = db.prices || {}; if (v) db.prices[sku] = v; else delete db.prices[sku]; save(); },
  };
}

function pgStore() {
  const { Pool } = require('pg');
  const external = /\.render\.com/.test(URL_DB);
  const pool = new Pool({ connectionString: URL_DB, max: 4, ssl: external ? true : undefined, connectionTimeoutMillis: 8000 });
  pool.on('error', (e) => console.log('База: ' + e.message));
  let ready;
  const q = async (sql, args) => {
    ready = ready || pool.query(`CREATE SEQUENCE IF NOT EXISTS order_no START 1001;
      CREATE TABLE IF NOT EXISTS orders (id int PRIMARY KEY DEFAULT nextval('order_no'), data jsonb NOT NULL);
      CREATE TABLE IF NOT EXISTS visits (day date PRIMARY KEY, n int NOT NULL);
      CREATE TABLE IF NOT EXISTS prices (sku text PRIMARY KEY, price int NOT NULL, old int NOT NULL);
      CREATE TABLE IF NOT EXISTS meta (key text PRIMARY KEY, data jsonb NOT NULL);
      CREATE TABLE IF NOT EXISTS payments (invoice_id text PRIMARY KEY, order_id int, status text NOT NULL,
        amount int NOT NULL, created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL, key text NOT NULL);`)
      .catch((e) => { ready = null; throw e; });
    await ready;
    return (await pool.query(sql, args)).rows;
  };
  const row = (r) => ({ ...r.data, id: r.id });
  return {
    kind: 'db',
    async add(o) { const [r] = await q('INSERT INTO orders (data) VALUES ($1) RETURNING id', [o]); o.id = r.id; return o; },
    async get(id) { const [r] = await q('SELECT id, data FROM orders WHERE id=$1', [id]); return r ? row(r) : null; },
    async list() { return (await q('SELECT id, data FROM orders ORDER BY id DESC LIMIT 2000')).map(row); },
    async put(o) { await q('UPDATE orders SET data=$2 WHERE id=$1', [o.id, o]); },
    async remove(id) { await q('DELETE FROM orders WHERE id=$1', [id]); },
    async visit() { await q('INSERT INTO visits (day, n) VALUES ($1, 1) ON CONFLICT (day) DO UPDATE SET n = visits.n + 1', [today()]); },
    async visits() { return Object.fromEntries((await q("SELECT to_char(day,'YYYY-MM-DD') d, n FROM visits")).map((r) => [r.d, r.n])); },
    async prices() { return Object.fromEntries((await q('SELECT sku, price, old FROM prices')).map((r) => [r.sku, [r.price, r.old]])); },
    async stock() { const [r] = await q("SELECT data FROM meta WHERE key='stock'"); return r ? r.data : null; },
    async setStock(v) { await q("INSERT INTO meta (key, data) VALUES ('stock', $1) ON CONFLICT (key) DO UPDATE SET data=$1", [v]); },
    async putPayment(p) {
      await q(`INSERT INTO payments (invoice_id, order_id, status, amount, created_at, updated_at, key) VALUES ($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT (invoice_id) DO UPDATE SET status=$3, amount=$4, updated_at=$6`, [p.invoiceId, p.orderId, p.status, p.amount, p.createdAt, p.updatedAt, p.key]);
    },
    async payment(id) {
      const [r] = await q('SELECT * FROM payments WHERE invoice_id=$1', [id]);
      return r ? { invoiceId: r.invoice_id, orderId: r.order_id, status: r.status, amount: r.amount, createdAt: r.created_at.toISOString(), updatedAt: r.updated_at.toISOString(), key: r.key } : null;
    },
    async setPrice(sku, v) {
      if (!v) return void await q('DELETE FROM prices WHERE sku=$1', [sku]);
      await q('INSERT INTO prices (sku, price, old) VALUES ($1,$2,$3) ON CONFLICT (sku) DO UPDATE SET price=$2, old=$3', [sku, v[0], v[1]]);
    },
  };
}

module.exports = URL_DB ? pgStore() : fileStore();
