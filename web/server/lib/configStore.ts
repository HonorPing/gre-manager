import { spawn } from "node:child_process";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { paths } from "../config.ts";
import { ApiError } from "../errors.ts";

const WRITER = path.resolve(path.dirname(new URL(import.meta.url).pathname), "config-writer.mjs");

function exec(cmd: string, args: string[]): Promise<{ code: number; stderr: string; stdout: string }> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (b: Buffer) => (stdout += b.toString()));
    child.stderr?.on("data", (b: Buffer) => (stderr += b.toString()));
    child.on("error", (e) => resolve({ code: 127, stderr: e.message, stdout: "" }));
    child.on("close", (code) => resolve({ code: code ?? 1, stderr, stdout }));
  });
}

/**
 * Settings are the one place the web writes a file the CLI also writes: the
 * config lives in the CLI's config.json and nowhere else. The write goes
 * through the CLI's own lock file (flock, same path as core/common.sh gm_lock)
 * so a concurrent CLI action cannot interleave with it.
 */
export async function patchSettings(patch: Record<string, unknown>): Promise<void> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "gm-cfg-"));
  const patchFile = path.join(dir, "patch.json");
  try {
    await fsp.writeFile(patchFile, JSON.stringify(patch), { mode: 0o600 });
    const base = ["-w", "20", paths.lockFile, process.execPath, WRITER, paths.config, patchFile, paths.allocations];
    let res = await exec("flock", base);
    if (res.code === 127 || /ENOENT/.test(res.stderr)) {
      res = await exec(process.execPath, [WRITER, paths.config, patchFile, paths.allocations]);
    }
    if (res.code !== 0) {
      throw new ApiError("internal", `ذخیره تنظیمات ناموفق بود: ${res.stderr.trim().slice(0, 200)}`);
    }
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
}
