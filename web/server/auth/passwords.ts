import crypto from "node:crypto";
import { paths } from "../config.ts";
import { atomicWriteJson, readJsonFile } from "../lib/fsx.ts";

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEYLEN = 64;

export interface AuthRecord {
  version: number;
  username: string;
  password: { algo: "scrypt"; salt: string; hash: string; n: number; r: number; p: number };
  updated_at: string;
}

function scrypt(password: string, salt: Buffer, n: number, r: number, p: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, KEYLEN, { N: n, r, p, maxmem: 256 * 1024 * 1024 }, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
}

export async function hashPassword(password: string): Promise<AuthRecord["password"]> {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, SCRYPT_N, SCRYPT_R, SCRYPT_P);
  return {
    algo: "scrypt",
    salt: salt.toString("base64"),
    hash: hash.toString("base64"),
    n: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  };
}

export async function loadAuth(): Promise<AuthRecord | null> {
  const rec = await readJsonFile<AuthRecord>(paths.webAuth);
  if (!rec || !rec.password?.hash) return null;
  return rec;
}

export async function setPassword(username: string, password: string): Promise<void> {
  const record: AuthRecord = {
    version: 1,
    username,
    password: await hashPassword(password),
    updated_at: new Date().toISOString(),
  };
  await atomicWriteJson(paths.webAuth, record, 0o600);
}

export async function verifyPassword(username: string, password: string): Promise<boolean> {
  const rec = await loadAuth();
  if (!rec) return false;
  // Compare digests in constant time; the username compare is not a secret.
  const salt = Buffer.from(rec.password.salt, "base64");
  const expected = Buffer.from(rec.password.hash, "base64");
  const nameOk = crypto.timingSafeEqual(
    crypto.createHash("sha256").update(username).digest(),
    crypto.createHash("sha256").update(rec.username).digest(),
  );
  const got = await scrypt(password, salt, rec.password.n, rec.password.r, rec.password.p);
  const passOk = got.length === expected.length && crypto.timingSafeEqual(got, expected);
  return nameOk && passOk;
}

export function passwordProblem(password: string): string | null {
  if (password.length < 10) return "رمز عبور باید حداقل ۱۰ کاراکتر باشد.";
  if (/^\d+$/.test(password)) return "رمز عبور نباید فقط عدد باشد.";
  if (password.length > 256) return "رمز عبور بیش از حد بلند است.";
  return null;
}
