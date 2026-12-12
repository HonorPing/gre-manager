import { buildApp } from "./app.ts";
import { config, paths } from "./config.ts";
import { purgeExpired } from "./auth/sessions.ts";
import { jobs } from "./jobs/manager.ts";
import { loadAuth } from "./auth/passwords.ts";
import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";

async function main(): Promise<void> {
  const app = await buildApp();

  if (!(await loadAuth())) {
    // First boot without an admin: mint a one-time setup token that only
    // someone with filesystem access can read.
    const tokenFile = path.join(paths.web, "setup.token");
    if (!fs.existsSync(tokenFile)) {
      const token = crypto.randomBytes(24).toString("base64url");
      fs.mkdirSync(paths.web, { recursive: true, mode: 0o700 });
      fs.writeFileSync(tokenFile, token + "\n", { mode: 0o600 });
    }
    app.log.warn(
      `رمز عبور تنظیم نشده است. توکن راه‌اندازی اولیه در ${tokenFile} قرار دارد (یا با «gre-manager web passwd» رمز بگذارید).`,
    );
  }

  await purgeExpired();
  void jobs.prune();
  const timers = [
    setInterval(() => void purgeExpired(), 30 * 60 * 1000),
    setInterval(() => void jobs.prune(), 60 * 60 * 1000),
  ];
  for (const t of timers) t.unref();

  const isLoopback = ["127.0.0.1", "::1", "localhost"].includes(config.host);
  if (!isLoopback && !config.publicUrl) {
    app.log.warn(
      `پنل روی ${config.host} گوش می‌دهد بدون GM_WEB_PUBLIC_URL؛ کوکی نشست Secure نخواهد بود. برای دسترسی عمومی از Nginx + HTTPS استفاده کنید.`,
    );
  }

  const close = async () => {
    app.log.info("stopping");
    await app.close();
    process.exit(0);
  };
  process.on("SIGTERM", close);
  process.on("SIGINT", close);

  await app.listen({ host: config.host, port: config.port });
  app.log.info(`GRE Manager web panel on http://${config.host}:${config.port}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
