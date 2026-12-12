import { createHmac, timingSafeEqual } from "node:crypto";

export type TelegramUser = {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
  language_code?: string;
};

const MAX_AGE_SECONDS = 24 * 60 * 60;

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

/**
 * Verifies Telegram WebApp initData exactly as Telegram documents it:
 * secret = HMAC_SHA256(key="WebAppData", msg=bot_token), then HMAC_SHA256 over
 * the data-check-string. No token configured means no verification is possible,
 * and the caller must fall back to the explicit development auth switch.
 */
export function verifyInitData(initData: string, botToken: string): TelegramUser | null {
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) return null;
  params.delete("hash");

  const authDate = Number(params.get("auth_date") ?? "0");
  if (!authDate || Date.now() / 1000 - authDate > MAX_AGE_SECONDS) return null;

  const dataCheckString = [...params.entries()]
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join("\n");

  const secret = createHmac("sha256", "WebAppData").update(botToken).digest();
  const computed = createHmac("sha256", secret).update(dataCheckString).digest("hex");
  if (!safeEqual(computed, hash)) return null;

  const raw = params.get("user");
  if (!raw) return null;
  try {
    return JSON.parse(raw) as TelegramUser;
  } catch {
    return null;
  }
}

export function adminToken(password: string, secret: string, issuedAt = Date.now()): string {
  const body = `${issuedAt}`;
  const mac = createHmac("sha256", secret).update(`${body}:${password}`).digest("hex");
  return `${body}.${mac}`;
}

export function verifyAdminToken(token: string, password: string, secret: string, ttlMs = 12 * 60 * 60 * 1000): boolean {
  const [body, mac] = token.split(".");
  if (!body || !mac) return false;
  const issuedAt = Number(body);
  if (!Number.isFinite(issuedAt) || Date.now() - issuedAt > ttlMs) return false;
  const expected = createHmac("sha256", secret).update(`${body}:${password}`).digest("hex");
  return safeEqual(mac, expected);
}
