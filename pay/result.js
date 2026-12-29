const q = new URLSearchParams(location.search);
const show = (icon, title, text) => {
  document.getElementById('icon').textContent = icon;
  document.getElementById('title').textContent = title;
  document.getElementById('text').textContent = text;
};
const VIEW = {
  success: ['✅', 'Оплата пройшла', 'Дякуємо!'],
  failure: ['❌', 'Оплата не пройшла', 'Гроші не списані або повернуться на картку. Спробуйте ще раз.'],
  expired: ['⌛', 'Час на оплату вийшов', 'Оформіть замовлення ще раз.'],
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
    if (['success', 'failure', 'expired', 'reversed'].includes(d.status)) return;
  } catch (e) {
    show('⏳', 'Немає зв’язку', 'Пробуємо ще раз…');
  }
  if (++tries < 20) setTimeout(check, 3000);
}
check();
