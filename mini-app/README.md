# HonorPing Mini App

Telegram Mini App (فروشگاه حجم/مدت، کیف پول، سرویس‌ها، پشتیبانی) و پنل مدیریت وب آن.

## اجرا

```bash
cd mini-app
npm install
npm run build
HP_ADMIN_PASSWORD='<رمز>' HP_BOT_TOKEN='<توکن ربات>' npm start
# http://127.0.0.1:8790  → مینی‌اپ
# http://127.0.0.1:8790/admin.html → پنل مدیریت
```

متغیرها:

| متغیر | توضیح |
| --- | --- |
| `HP_PORT` / `HP_HOST` | پورت و آدرس شنود (پیش‌فرض `8790` / `127.0.0.1`) |
| `HP_BOT_TOKEN` | توکن ربات؛ برای اعتبارسنجی امضای `initData` تلگرام |
| `HP_ADMIN_PASSWORD` | رمز ورود پنل مدیریت (بدون آن پنل قفل است: `503`) |
| `HP_ADMIN_SECRET` | کلید امضای توکن مدیر (پیش‌فرض: تصادفی در هر اجرا) |
| `HP_DATA_DIR` | محل فایل `store.json` (پیش‌فرض `./data`) |
| `HP_DEV_AUTH=1` | فقط توسعه محلی: پذیرش هدر `x-dev-user` |

در حالت توسعه با `?dev=<id>` می‌توان بدون تلگرام وارد شد (`HP_DEV_AUTH=1`).

## معماری

- `server/`: HTTP بدون فریم‌ورک، API روی یک فایل JSON اتمیک (`server/store.ts`).
  اعتبارسنجی `initData` مطابق مستندات تلگرام (`server/telegram.ts`).
- `src/`: مینی‌اپ React؛ `src/admin/`: پنل مدیریت (ورودی دوم Vite روی `admin.html`).
- `src/styles.css`: توکن‌های طراحی و سیستم حرکت؛ احترام به `prefers-reduced-motion`.
- پرداخت: کیف پول با دفتر تراکنش واقعی؛ کارت به کارت تا تأیید پشتیبانی «در انتظار» می‌ماند
  و هیچ پرداختی خودکار موفق ثبت نمی‌شود.

## تست

```bash
npm test          # تست‌های API روی سرور واقعی و دایرکتوری موقت
npm run typecheck
```
