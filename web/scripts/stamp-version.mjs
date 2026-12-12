#!/usr/bin/env node
// Writes the version stamps the panel reports. Runs after the build, so what the
// panel shows is what was actually built - not a constant in the source.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");

function readTrim(file) {
  try {
    const v = fs.readFileSync(file, "utf8").split("\n")[0].trim();
    return v || null;
  } catch {
    return null;
  }
}

function commit() {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root, encoding: "utf8" }).trim() || null;
  } catch {
    return null;
  }
}

const version =
  (process.env.GM_VERSION || "").trim() ||
  readTrim(path.join(root, "..", "VERSION")) ||
  readTrim(path.join(root, "VERSION")) ||
  readTrim(path.join(root, "dist", "server", "VERSION")) ||
  (() => {
    try {
      return JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version || "0.0.0";
    } catch {
      return "0.0.0";
    }
  })();

const clientDir = path.join(root, "dist", "client");
const serverDir = path.join(root, "dist", "server");
if (!fs.existsSync(clientDir)) {
  console.error(`[stamp] no build output at ${clientDir}`);
  process.exit(1);
}

const indexFile = path.join(clientDir, "index.html");
const index = fs.existsSync(indexFile) ? fs.readFileSync(indexFile, "utf8") : "";
// The build id is a fingerprint of what the browser will actually load.
const id = crypto.createHash("sha256").update(index).digest("hex").slice(0, 12);

fs.writeFileSync(path.join(clientDir, "VERSION"), `${version}\n`);
if (fs.existsSync(serverDir)) fs.writeFileSync(path.join(serverDir, "VERSION"), `${version}\n`);
fs.writeFileSync(
  path.join(clientDir, "build.json"),
  `${JSON.stringify({ version, id, commit: commit(), built_at: new Date().toISOString() }, null, 2)}\n`,
);
console.log(`[stamp] version ${version}, build ${id}`);
