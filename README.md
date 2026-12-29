# Kontora Systems

Інтернет-магазин. Запуск: `npm start`. Ключ Нової пошти задається змінною середовища `NP_KEY` (не зберігайте його в коді).

## Адмінпанель
Адреса: /admin. Змінні в Render → Environment: ADMIN_PASSWORD (щонайменше 8 символів) і DATABASE_URL (Internal Database URL бази cooperstore-db).
catalog.json містить ціни, за якими сервер рахує замовлення: оновлюйте його разом із каталогом на сторінці.

## Оплата monobank
Render → Environment: `MONO_TOKEN` (тестовий з api.monobank.ua або бойовий з кабінету еквайрингу). Webhook `/api/payment/webhook` (підпис X-Sign перевіряється), результат `/payment-result`, записи в таблиці `payments`, логи в Render → Logs.
