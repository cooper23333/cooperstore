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
    async mediaIndex() { return Object.fromEntries(Object.entries(db.media || {}).map(([k, m]) => [k, { v: m.v, desc: m.desc, photo: !!m.photo }])); },
    async photo(sku) { const m = (db.media || {})[sku]; return m && m.photo ? Buffer.from(m.photo, 'base64') : null; },
    async setMedia(sku, d) {
      db.media = db.media || {};
      const m = { ...db.media[sku], v: Date.now() };
      if (d.desc !== undefined) m.desc = d.desc;
      if (d.photo !== undefined) m.photo = d.photo && d.photo.toString('base64');
      if (m.desc || m.photo) db.media[sku] = m; else delete db.media[sku];
      save();
    },
    async names() { return db.names || {}; },
    async setNames(v) { db.names = v; save(); },
    async campaigns() {
      return (db.campaigns || []).map((c) => ({ ...c, boxes: c.boxes.map(({ percent, label, next, token, used }) => ({ percent, label, next, claimed: !!token, used })) })).reverse();
    },
    async addCampaign(c, boxes) { db.campaigns = db.campaigns || []; db.campaigns.push({ ...c, stopped: false, boxes: boxes.map((b) => ({ ...b, token: '', used: false })) }); save(); },
    async stopCampaign(id) { const c = (db.campaigns || []).find((x) => x.id === id); if (c) c.stopped = true; save(); },
    async claimBox(id, token) {
      const c = (db.campaigns || []).find((x) => x.id === id), free = c ? c.boxes.filter((b) => !b.token) : [];
      if (!free.length) return null;
      const b = free[Math.floor(Math.random() * free.length)];
      b.token = token; save(); return { percent: b.percent, label: b.label, next: b.next };
    },
    async box(token) {
      for (const c of db.campaigns || []) { const b = token && c.boxes.find((x) => x.token === token); if (b) return { percent: b.percent, label: b.label, next: b.next, used: b.used, to: c.to }; }
      return null;
    },
    async useBox(token) {
      for (const c of db.campaigns || []) { const b = token && c.boxes.find((x) => x.token === token); if (b && !b.used) { b.used = true; save(); return true; } }
      return false;
    },
    async promos() { return Object.values(db.promos || {}).sort((a, b) => b.createdAt.localeCompare(a.createdAt)); },
    async promo(code) { return (db.promos && Object.hasOwn(db.promos, code) && db.promos[code]) || null; },
    async addPromo(p) { db.promos = db.promos || {}; if (Object.hasOwn(db.promos, p.code)) return false; db.promos[p.code] = p; save(); return true; },
    async removePromo(code) { if (db.promos) delete db.promos[code]; save(); },
    async usePromo(code) {
      const p = db.promos && Object.hasOwn(db.promos, code) && db.promos[code];
      if (!p || p.used >= p.uses || (p.expires && p.expires < today())) return false;
      p.used++; save(); return true;
    },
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
      CREATE TABLE IF NOT EXISTS media (sku text PRIMARY KEY, descr text, photo bytea, v bigint NOT NULL);
      CREATE TABLE IF NOT EXISTS promos (code text PRIMARY KEY, percent int NOT NULL, uses int NOT NULL, used int NOT NULL DEFAULT 0,
        expires date, note text NOT NULL, created_at timestamptz NOT NULL);
      CREATE TABLE IF NOT EXISTS campaigns (id text PRIMARY KEY, from_d date NOT NULL, to_d date NOT NULL, new_only boolean NOT NULL,
        spread boolean NOT NULL, stopped boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL);
      CREATE TABLE IF NOT EXISTS boxes (id serial PRIMARY KEY, campaign text NOT NULL, percent int NOT NULL, label text NOT NULL DEFAULT '', next boolean NOT NULL DEFAULT false, token text UNIQUE, used boolean NOT NULL DEFAULT false);
      CREATE TABLE IF NOT EXISTS meta (key text PRIMARY KEY, data jsonb NOT NULL);
      CREATE TABLE IF NOT EXISTS payments (invoice_id text PRIMARY KEY, order_id int, status text NOT NULL,
        amount int NOT NULL, created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL, key text NOT NULL);`)
      .catch((e) => { ready = null; throw e; });
    await ready;
    return (await pool.query(sql, args)).rows;
  };
  const row = (r) => ({ ...r.data, id: r.id });
  const PROMO = "SELECT code, percent, uses, used, to_char(expires,'YYYY-MM-DD') AS expires, note, created_at FROM promos";
  const promoRow = (r) => ({ code: r.code, percent: r.percent, uses: r.uses, used: r.used, expires: r.expires || '', note: r.note, createdAt: r.created_at.toISOString() });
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
    async mediaIndex() {
      return Object.fromEntries((await q('SELECT sku, descr, v, photo IS NOT NULL AS photo FROM media')).map((r) => [r.sku, { v: Number(r.v), desc: r.descr, photo: r.photo }]));
    },
    async photo(sku) { const [r] = await q('SELECT photo FROM media WHERE sku=$1', [sku]); return (r && r.photo) || null; },
    async setMedia(sku, d) {
      await q('INSERT INTO media (sku, v) VALUES ($1, $2) ON CONFLICT (sku) DO UPDATE SET v=$2', [sku, Date.now()]);
      if (d.desc !== undefined) await q('UPDATE media SET descr=$2 WHERE sku=$1', [sku, d.desc]);
      if (d.photo !== undefined) await q('UPDATE media SET photo=$2 WHERE sku=$1', [sku, d.photo]);
      await q('DELETE FROM media WHERE sku=$1 AND descr IS NULL AND photo IS NULL', [sku]);
    },
    async names() { const [r] = await q("SELECT data FROM meta WHERE key='names'"); return r ? r.data : {}; },
    async setNames(v) { await q("INSERT INTO meta (key, data) VALUES ('names', $1) ON CONFLICT (key) DO UPDATE SET data=$1", [v]); },
    async campaigns() {
      const list = await q("SELECT id, to_char(from_d,'YYYY-MM-DD') AS f, to_char(to_d,'YYYY-MM-DD') AS t, new_only, spread, stopped FROM campaigns ORDER BY created_at DESC LIMIT 100");
      const boxes = await q('SELECT campaign, percent, label, next, token IS NOT NULL AS claimed, used FROM boxes WHERE campaign = ANY($1)', [list.map((c) => c.id)]);
      return list.map((c) => ({ id: c.id, from: c.f, to: c.t, newOnly: c.new_only, spread: c.spread, stopped: c.stopped,
        boxes: boxes.filter((b) => b.campaign === c.id).map(({ percent, label, next, claimed, used }) => ({ percent, label, next, claimed, used })) }));
    },
    // одним запитом: акція і всі її коробки з'являються разом
    async addCampaign(c, boxes) {
      await q(`WITH c AS (INSERT INTO campaigns (id, from_d, to_d, new_only, spread, created_at) VALUES ($1,$2,$3,$4,$5,now()) RETURNING id)
        INSERT INTO boxes (campaign, percent, label, next) SELECT c.id, b.* FROM c, unnest($6::int[], $7::text[], $8::boolean[]) AS b`,
        [c.id, c.from, c.to, c.newOnly, c.spread, boxes.map((b) => b.percent), boxes.map((b) => b.label), boxes.map((b) => b.next)]);
    },
    async stopCampaign(id) { await q('UPDATE campaigns SET stopped=true WHERE id=$1', [id]); },
    async claimBox(id, token) {
      const [r] = await q(`UPDATE boxes SET token=$2 WHERE id = (SELECT id FROM boxes WHERE campaign=$1 AND token IS NULL ORDER BY random() LIMIT 1 FOR UPDATE SKIP LOCKED)
        AND token IS NULL RETURNING percent, label, next`, [id, token]);
      return r || null;
    },
    async box(token) {
      const [r] = await q("SELECT b.percent, b.label, b.next, b.used, to_char(c.to_d,'YYYY-MM-DD') AS t FROM boxes b JOIN campaigns c ON c.id=b.campaign WHERE b.token=$1", [token]);
      return r ? { percent: r.percent, label: r.label, next: r.next, used: r.used, to: r.t } : null;
    },
    async useBox(token) { return (await q('UPDATE boxes SET used=true WHERE token=$1 AND NOT used RETURNING id', [token])).length > 0; },
    async promos() { return (await q(PROMO + ' ORDER BY created_at DESC LIMIT 1000')).map(promoRow); },
    async promo(code) { const [r] = await q(PROMO + ' WHERE code=$1', [code]); return r ? promoRow(r) : null; },
    async addPromo(p) {
      return (await q('INSERT INTO promos (code, percent, uses, expires, note, created_at) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING code',
        [p.code, p.percent, p.uses, p.expires || null, p.note, p.createdAt])).length > 0;
    },
    async removePromo(code) { await q('DELETE FROM promos WHERE code=$1', [code]); },
    // одним запитом, щоб одноразовий код не спрацював двічі
    async usePromo(code) {
      return (await q('UPDATE promos SET used=used+1 WHERE code=$1 AND used<uses AND (expires IS NULL OR expires>=$2::date) RETURNING code', [code, today()])).length > 0;
    },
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
