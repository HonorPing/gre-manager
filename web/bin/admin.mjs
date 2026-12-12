#!/usr/bin/env node
// تنظیم رمز مدیر وب‌پنل از خط فرمان (gre-manager web passwd)
//
// همان ماژول رمزنگاری build‌شده سرور را استفاده می‌کند تا الگوریتم scrypt و
// ساختار auth.json دقیقاً یکی باشد و دو پیاده‌سازی موازی نداشته باشیم.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const modulePath = path.join(here, "..", "dist", "server", "auth", "passwords.js");

const [user, password] = process.argv.slice(2);

if (!user || !password) {
  console.error("استفاده: node bin/admin.mjs <user> <password>");
  process.exit(2);
}

if (!fs.existsSync(modulePath)) {
  console.error(`build سرور پیدا نشد: ${modulePath}\nابتدا «gre-manager web install» یا «npm run build» را اجرا کنید.`);
  process.exit(2);
}

const { setPassword, passwordProblem } = await import(modulePath);

const problem = passwordProblem(password);
if (problem) {
  console.error(problem);
  process.exit(2);
}

await setPassword(user, password);

// توکن راه‌اندازی اولیه پس از تعیین رمز بی‌مصرف است
const etc = process.env.GM_ETC || "/etc/gre-manager";
const tokenFile = path.join(etc, "web", "setup.token");
try {
  fs.rmSync(tokenFile, { force: true });
} catch {
  /* حذف نکردن توکن مانع تنظیم رمز نیست */
}

console.log(`[OK] رمز کاربر ${user} ذخیره شد.`);
