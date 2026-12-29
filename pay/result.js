const q = new URLSearchParams(location.search);
const show = (icon, title, text) => {
  document.getElementById('icon').textContent = icon;
  document.getElementById('title').textContent = title;
  document.getElementById('text').textContent = text;
};
const VIEW = {
  success: ['✅', 'Оплата пройшла', 'Дякуємо!'],
  failure: ['❌', 'Оплата не пройшла', 'Гроші не списані або повернуться на картку. Зараз повернемо вас у кошик.'],
  expired: ['⌛', 'Час на оплату вийшов', 'Зараз повернемо вас у кошик.'],
  reversed: ['↩️', 'Кошти повернено', ''],
  processing: ['⏳', 'Оплата обробляється', 'Зазвичай це кілька секунд.'],
  hold: ['⏳', 'Кошти зарезервовані', 'Чекаємо підтвердження.'],
  created: ['🕓', 'Ще не оплачено', 'Якщо ви вже заплатили, зачекайте кілька секунд.'],
};
let tries = 0;
async function check() {
  try {
    const r = await fetch('/api/payment/status?p=' + encodeURIComponent(q.get('p') || '') + '&k=' + encodeURIComponent(q.get('k') || ''));
    if (r.status === 404) return show('❓', 'Платіж не знайдено', '');
    const d = await r.json();
    const [icon, title, text] = VIEW[d.status] || VIEW.processing;
    show(icon, title, (d.order ? 'Замовлення № ' + d.order + '. ' : 'Тестова оплата. ') + d.amount + ' грн. ' + text);
    // не оплачено: можна повернутися в кошик, де товари й дані вже заповнені
    const failed = d.order && ['failure', 'expired'].includes(d.status);
    document.getElementById('back').hidden = !(failed || (d.order && d.status === 'created'));
    if (failed) setTimeout(() => location.replace('/#retry'), 4000);
    if (['success', 'failure', 'expired', 'reversed'].includes(d.status)) return;
  } catch (e) {
    show('⏳', 'Немає зв’язку', 'Пробуємо ще раз…');
  }
  if (++tries < 20) setTimeout(check, 3000);
}
check();
