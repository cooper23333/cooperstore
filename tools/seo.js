// Оновлює seo.json (назви й описи товарів) після зміни каталогу.
// Потрібен playwright: запустіть сайт на порту 8097 і виконайте `node tools/seo.js`.
const { chromium } = require('playwright');
const fs = require('fs');
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage();
  await p.route('https://fonts.**', (r) => r.abort());
  await p.goto('http://127.0.0.1:8097/');
  await p.waitForFunction(() => Object.keys(DESC).length > 0);
  const data = await p.evaluate(() => Object.fromEntries(P.map((x, i) => {
    const t = new DOMParser().parseFromString(DESC[i] || '', 'text/html').body.textContent.replace(/\s+/g, ' ').trim();
    const head = x[0] + '. ' + (x[2] ? 'Ціна ' + x[2] + ' грн. ' : '') + 'Доставка Новою поштою. ';
    let d = head + t;
    if (d.length > 170) d = d.slice(0, 170).replace(/\s+\S*$/, '') + '…';
    return [SLUG[i], [x[0], d.trim()]];
  })));
  fs.writeFileSync(__dirname + '/../seo.json', JSON.stringify(data));
  console.log(Object.keys(data).length);
  await b.close();
})();
