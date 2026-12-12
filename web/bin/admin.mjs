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
  console.error("Usage: node bin/admin.mjs <user> <password>");
  process.exit(2);
}

if (!fs.existsSync(modulePath)) {
  console.error(`server build not found: ${modulePath}\nRun "gre-manager web install" or "npm run build" first.`);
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

// Keep the current login readable for `gre-manager web info` (root-only file).
const credFile = path.join(etc, "web", "password.txt");
try {
  fs.mkdirSync(path.dirname(credFile), { recursive: true, mode: 0o700 });
  fs.writeFileSync(credFile, `${user}\t${password}\n`, { mode: 0o600 });
  fs.chmodSync(credFile, 0o600);
} catch (e) {
  console.error(`[WARN] could not save login details to ${credFile}: ${e.message}`);
}

console.log(`[OK] Password saved for user ${user}.`);
