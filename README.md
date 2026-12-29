# Kontora Systems

Інтернет-магазин. Запуск: `npm start`. Ключ Нової пошти задається змінною середовища `NP_KEY` (не зберігайте його в коді).

## Адмінпанель
Адреса: /admin. Змінні в Render → Environment: ADMIN_PASSWORD (щонайменше 8 символів) і DATABASE_URL (Internal Database URL бази cooperstore-db).
catalog.json містить ціни, за якими сервер рахує замовлення: оновлюйте його разом із каталогом на сторінці.
Оплата карткою: MONO_TOKEN (токен еквайрингу monobank) у Render → Environment.
