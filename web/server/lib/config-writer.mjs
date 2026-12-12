// Applies a settings patch to the CLI's own config.json under the CLI's lock.
// Called only with fixed argv (config path, patch path, allocations path) and
// never with data that reaches a shell.
import fs from "node:fs";
import path from "node:path";

const [configPath, patchPath, allocPath] = process.argv.slice(2);
if (!configPath || !patchPath) {
  console.error("usage: config-writer.mjs <config.json> <patch.json> [allocations.json]");
  process.exit(2);
}

const patch = JSON.parse(fs.readFileSync(patchPath, "utf8"));
const readJson = (p, fallback) => {
  try {
    const raw = fs.readFileSync(p, "utf8");
    return raw.trim() ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
};

function writeAtomic(file, value, mode = 0o600) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`);
  const fd = fs.openSync(tmp, "w", mode);
  try {
    fs.writeFileSync(fd, JSON.stringify(value, null, 2) + "\n");
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
  fs.chmodSync(file, mode);
}

const current = readJson(configPath, {});
const merged = { ...current, ...patch };
merged.updated_at = new Date().toISOString();
writeAtomic(configPath, merged);

if (allocPath && typeof patch.range === "string") {
  const alloc = readJson(allocPath, { version: 1, range: patch.range, allocations: {}, released: [] });
  alloc.range = patch.range;
  writeAtomic(allocPath, alloc);
}

process.stdout.write(JSON.stringify({ ok: true, keys: Object.keys(patch) }));
