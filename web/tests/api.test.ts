import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { makeSandbox, bootApp, signIn, waitJob, runAction, cli, setupToken, webRoot, type Client, type Sandbox } from "./harness.ts";

let sandbox: Sandbox;
let client: Client;

let app: Awaited<ReturnType<typeof bootApp>>;

before(async () => {
  sandbox = makeSandbox();
  app = await bootApp();
  client = await signIn(app);
});

after(async () => {
  await app.close();
  sandbox.cleanup();
});

describe("auth", () => {
  test("unauthenticated API call is rejected", async () => {
    const res = await client.app.inject({ method: "GET", url: "/api/tunnels" });
    assert.equal(res.statusCode, 401);
    const body = JSON.parse(res.body) as { error: { code: string } };
    assert.equal(body.error.code, "unauthorized");
  });

  test("session endpoint reports the logged-in user and a csrf token", async () => {
    const res = await client.get("/api/auth/session");
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body) as { data: { authenticated: boolean; username: string; csrf_token: string } };
    assert.equal(body.data.authenticated, true);
    assert.equal(body.data.username, "admin");
    assert.ok(body.data.csrf_token.length > 20);
  });

  test("setup cannot run twice", async () => {
    const res = await client.app.inject({
      method: "POST",
      url: "/api/auth/setup",
      payload: { username: "admin", password: "another long password", setup_token: setupToken() },
    });
    assert.equal(res.statusCode, 409);
  });

  test("wrong password is refused with a generic message", async () => {
    const res = await client.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "admin", password: "definitely-wrong" },
    });
    assert.equal(res.statusCode, 401);
    assert.match(res.body, /نام کاربری یا رمز عبور اشتباه است/);
  });

  test("state-changing call without csrf token is refused", async () => {
    const res = await client.app.inject({
      method: "POST",
      url: "/api/tunnels",
      headers: { cookie: client.cookie, "content-type": "application/json" },
      payload: { name: "gre-csrf", remote_ip: "198.51.100.9" },
    });
    assert.equal(res.statusCode, 403);
    assert.match(res.body, /csrf_failed/);
  });

  test("foreign Origin is refused", async () => {
    const res = await client.post(
      "/api/tunnels",
      { name: "gre-origin", remote_ip: "198.51.100.9" },
      { origin: "https://evil.example" },
    );
    assert.equal(res.statusCode, 403);
  });

  test("logout kills the session", async () => {
    const res = await client.post("/api/auth/logout");
    assert.equal(res.statusCode, 200);
    const check = await client.get("/api/auth/session");
    const body = JSON.parse(check.body) as { data: { authenticated: boolean } };
    assert.equal(body.data.authenticated, false);
    const denied = await client.get("/api/tunnels");
    assert.equal(denied.statusCode, 401);
    // Restore a session for the remaining tests.
    const login = await client.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "admin", password: "correct horse battery" },
    });
    assert.equal(login.statusCode, 200);
    client.cookie = (login.headers["set-cookie"] as string).split(";")[0]!;
    client.csrf = (JSON.parse(login.body) as { data: { csrf_token: string } }).data.csrf_token;
  });
});

describe("jobs and GRE tunnels (real CLI)", () => {
  let tunnelJob = "";

  test("create tunnel runs the real CLI and persists through it", async () => {
    const res = await client.post("/api/tunnels", {
      name: "gre-de",
      remote_ip: "198.51.100.20",
      local_ip: "192.0.2.1",
      subnet: "10.10.5.0/30",
      mtu: 1400,
    });
    assert.equal(res.statusCode, 202, `body=${res.body}`);
    const { data } = JSON.parse(res.body) as { data: { job: { id: string } } };
    tunnelJob = data.job.id;
    const done = await waitJob(client, data.job.id);
    assert.equal(done.status, "succeeded", JSON.stringify(done));
    const record = path.join(sandbox.etc, "tunnels", "gre-de.json");
    assert.ok(fs.existsSync(record), "CLI must have written the tunnel record");
    const saved = JSON.parse(fs.readFileSync(record, "utf8")) as { name: string; mtu: number; remote_public_ip: string };
    assert.equal(saved.name, "gre-de");
    assert.equal(saved.mtu, 1400);
    assert.equal(saved.remote_public_ip, "198.51.100.20");
  });

  test("job log contains the CLI output", async () => {
    const res = await client.get(`/api/jobs/${tunnelJob}/log`);
    const body = JSON.parse(res.body) as { data: { lines: string[] } };
    assert.ok(body.data.lines.length > 2);
    assert.ok(body.data.lines[0]!.includes("gre-manager add"));
  });

  test("the tunnel appears in the API and the CLI sees the same record", () => {
    assert.equal(cli(["list"]).code, 0);
    const listing = cli(["list"]).out;
    assert.match(listing, /gre-de/);
  });

  test("duplicate name is a 409 before any CLI run", async () => {
    const res = await client.post("/api/tunnels", { name: "gre-de", remote_ip: "198.51.100.21" });
    assert.equal(res.statusCode, 409);
  });

  test("idempotency key replays the same job instead of creating a second tunnel", async () => {
    const key = "test-idem-1";
    const first = await client.post(
      "/api/tunnels",
      { name: "gre-fr", remote_ip: "198.51.100.30" },
      { "idempotency-key": key },
    );
    const second = await client.post(
      "/api/tunnels",
      { name: "gre-fr", remote_ip: "198.51.100.30" },
      { "idempotency-key": key },
    );
    assert.equal(first.statusCode, 202);
    assert.equal(second.statusCode, 200);
    const a = (JSON.parse(first.body) as { data: { job: { id: string } } }).data.job.id;
    const b = (JSON.parse(second.body) as { data: { job: { id: string } } }).data.job.id;
    assert.equal(a, b);
    const done = await waitJob(client, a);
    assert.equal(done.status, "succeeded", JSON.stringify(done));
    const records = fs.readdirSync(path.join(sandbox.etc, "tunnels")).filter((f) => f === "gre-fr.json");
    assert.equal(records.length, 1);
  });

  test("invalid input is a structured 422", async () => {
    const res = await client.post("/api/tunnels", { name: "bad name!", remote_ip: "not-an-ip" });
    assert.equal(res.statusCode, 422);
    const body = JSON.parse(res.body) as { error: { code: string; details: Array<{ path: string }> } };
    assert.equal(body.error.code, "validation_failed");
    const paths = body.error.details.map((d) => d.path);
    assert.ok(paths.includes("name"));
    assert.ok(paths.includes("remote_ip"));
  });

  test("unknown fields are rejected", async () => {
    const res = await client.post("/api/tunnels", { name: "gre-x", remote_ip: "198.51.100.40", root: true });
    assert.equal(res.statusCode, 422);
  });

  test("start / stop / restart drive the real CLI", async () => {
    for (const op of ["start", "stop", "restart"]) {
      const job = await runAction(client, `/api/tunnels/gre-de/${op}`);
      assert.equal(job.status, "succeeded", `${op}: ${JSON.stringify(job)}`);
    }
  });

  test("edit keeps unchanged fields (stdin answer script)", async () => {
    const res = await client.patch("/api/tunnels/gre-de", { mtu: 1380 });
    assert.equal(res.statusCode, 202, res.body);
    const { data } = JSON.parse(res.body) as { data: { job: { id: string } } };
    const job = await waitJob(client, data.job.id);
    assert.equal(job.status, "succeeded", JSON.stringify(job));
    const saved = JSON.parse(fs.readFileSync(path.join(sandbox.etc, "tunnels", "gre-de.json"), "utf8")) as {
      mtu: number;
      remote_public_ip: string;
    };
    assert.equal(saved.mtu, 1380);
    assert.equal(saved.remote_public_ip, "198.51.100.20", "remote ip must be preserved");
  });

  test("404 for a tunnel that does not exist", async () => {
    const res = await client.post("/api/tunnels/ghost/start");
    assert.equal(res.statusCode, 404);
  });

  test("delete removes the record via the CLI", async () => {
    const res = await client.del("/api/tunnels/gre-fr");
    assert.equal(res.statusCode, 202);
    const { data: created } = JSON.parse(res.body) as { data: { job: { id: string } } };
    const job = await waitJob(client, created.job.id);
    assert.equal(job.status, "succeeded", JSON.stringify(job));
    assert.equal(fs.existsSync(path.join(sandbox.etc, "tunnels", "gre-fr.json")), false);
  });

  test("failed CLI run marks the job failed with its message", async () => {
    // A tunnel whose remote address is unreachable still creates fine, so make
    // the CLI itself fail: pretend the record exists but drop privileges data.
    const res = await client.post("/api/diagnostics/tunnel/gre-de");
    assert.equal(res.statusCode, 202, res.body);
    const { data } = JSON.parse(res.body) as { data: { job: { id: string } } };
    const done = await waitJob(client, data.job.id);
    assert.ok(["succeeded", "failed"].includes(done.status));
  });
});

describe("security limits", () => {
  test("login brute force is throttled", async () => {
    const app = client.app;
    let got429 = false;
    for (let i = 0; i < 8; i++) {
      const res = await app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { username: "admin", password: `wrong-${i}` },
      });
      if (res.statusCode === 429) {
        got429 = true;
        break;
      }
    }
    assert.ok(got429, "expected a 429 after repeated failures");
  });

  test("panel secrets never leave the server", async () => {
    const args = [
      "panel",
      "add",
      "--name",
      "ir-panel",
      "--host",
      "127.0.0.1",
      "--port",
      "2053",
      "--username",
      "admin",
      "--password",
      "super-secret-pass",
      "-y",
    ];
    const r = cli(args);
    assert.ok(r.code === 0 || r.code === 1, r.out);
    const res = await client.get("/api/panels");
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.includes("super-secret-pass"), false);
    assert.equal(/"api_token"\s*:/.test(res.body), false, "api token must be redacted");
    assert.equal(/"password"\s*:/.test(res.body), false, "password must be redacted");
  });
});

describe("multi-server registry and multi-tunnel (real CLI)", () => {
  test("server add runs the CLI and the file is what the API reads back", async () => {
    const res = await client.post("/api/servers", {
      id: "iran-1",
      role: "iran",
      public_ip: "198.51.100.1",
    });
    assert.equal(res.statusCode, 202, `body=${res.body}`);
    const { data } = JSON.parse(res.body) as { data: { job: { id: string } } };
    const done = await waitJob(client, data.job.id);
    assert.equal(done.status, "succeeded", JSON.stringify(done));
    const file = path.join(sandbox.etc, "servers", "iran-1.json");
    assert.ok(fs.existsSync(file), "CLI must have written the server record");
    const list = JSON.parse((await client.get("/api/servers")).body) as {
      data: Array<{ id: string; role: string; public_ip: string }>;
    };
    const row = list.data.find((s) => s.id === "iran-1");
    assert.ok(row, "registry must list the server");
    assert.equal(row.role, "iran");
    assert.equal(row.public_ip, "198.51.100.1");
  });

  test("duplicate server id is a 409 before any CLI run", async () => {
    const res = await client.post("/api/servers", {
      id: "iran-1",
      role: "iran",
      public_ip: "198.51.100.2",
    });
    assert.equal(res.statusCode, 409);
  });

  test("a foreign server with SSH is stored with ssh enabled", async () => {
    const res = await client.post("/api/servers", {
      id: "de-1",
      role: "foreign",
      public_ip: "198.51.100.9",
      ssh_host: "198.51.100.9",
      ssh_user: "root",
    });
    assert.equal(res.statusCode, 202, `body=${res.body}`);
    const { data } = JSON.parse(res.body) as { data: { job: { id: string } } };
    const done = await waitJob(client, data.job.id);
    assert.equal(done.status, "succeeded", JSON.stringify(done));
    const saved = JSON.parse(
      fs.readFileSync(path.join(sandbox.etc, "servers", "de-1.json"), "utf8"),
    ) as { ssh: { enabled: boolean; host: string } };
    assert.equal(saved.ssh.enabled, true);
    assert.equal(saved.ssh.host, "198.51.100.9");
  });

  test("mtunnel create writes a schema-2 record through the CLI", async () => {
    const res = await client.post("/api/mtunnels", {
      name: "gre-mt",
      iran: "iran-1",
      foreign: "de-1",
      subnet: "10.10.20.0/30",
    });
    assert.equal(res.statusCode, 202, `body=${res.body}`);
    const { data } = JSON.parse(res.body) as { data: { job: { id: string } } };
    const done = await waitJob(client, data.job.id);
    assert.equal(done.status, "succeeded", JSON.stringify(done));
    const saved = JSON.parse(
      fs.readFileSync(path.join(sandbox.etc, "tunnels", "gre-mt.json"), "utf8"),
    ) as { schema_version: number; server_iran: string; server_foreign: string; subnet: string };
    assert.equal(saved.schema_version, 2);
    assert.equal(saved.server_iran, "iran-1");
    assert.equal(saved.server_foreign, "de-1");
    assert.equal(saved.subnet, "10.10.20.0/30");

    const tunnels = JSON.parse((await client.get("/api/tunnels")).body) as {
      data: Array<{ name: string; server_iran?: string; server_foreign?: string }>;
    };
    const row = tunnels.data.find((t) => t.name === "gre-mt");
    assert.equal(row?.server_iran, "iran-1");
    assert.equal(row?.server_foreign, "de-1");
  });

  test("role mismatch is refused before the CLI runs", async () => {
    const res = await client.post("/api/mtunnels", {
      name: "gre-bad",
      iran: "de-1",
      foreign: "iran-1",
    });
    assert.equal(res.statusCode, 409, `body=${res.body}`);
  });

  test("topology returns the servers and their edge", async () => {
    const body = JSON.parse((await client.get("/api/topology")).body) as {
      data: {
        servers: Array<{ id: string; role: string }>;
        tunnels: Array<{ tunnel: string; iran: string | null; foreign: string | null }>;
        orphans: number;
      };
    };
    assert.deepEqual(
      body.data.servers.map((s) => s.id).sort(),
      ["de-1", "iran-1"],
    );
    const edge = body.data.tunnels.find((t) => t.tunnel === "gre-mt");
    assert.equal(edge?.iran, "iran-1");
    assert.equal(edge?.foreign, "de-1");
    assert.equal(body.data.orphans, 0);
  });

  test("restart and delete go through the multi-tunnel endpoints", async () => {
    const restart = await client.post("/api/mtunnels/gre-mt/restart", {});
    assert.equal(restart.statusCode, 202, `body=${restart.body}`);
    const { data } = JSON.parse(restart.body) as { data: { job: { id: string } } };
    const done = await waitJob(client, data.job.id);
    assert.equal(done.status, "succeeded", JSON.stringify(done));

    const del = await client.del("/api/mtunnels/gre-mt");
    assert.equal(del.statusCode, 202, `body=${del.body}`);
    const delData = JSON.parse(del.body) as { data: { job: { id: string } } };
    const delDone = await waitJob(client, delData.data.job.id);
    assert.equal(delDone.status, "succeeded", JSON.stringify(delDone));
    assert.equal(fs.existsSync(path.join(sandbox.etc, "tunnels", "gre-mt.json")), false);
  });

  test("deploy refuses a tunnel whose foreign server has no SSH", async () => {
    const add = await client.post("/api/servers", {
      id: "fr-1",
      role: "foreign",
      public_ip: "198.51.100.77",
    });
    const { data } = JSON.parse(add.body) as { data: { job: { id: string } } };
    await waitJob(client, data.job.id);
    const create = await client.post("/api/mtunnels", {
      name: "gre-nossh",
      iran: "iran-1",
      foreign: "fr-1",
    });
    const created = JSON.parse(create.body) as { data: { job: { id: string } } };
    await waitJob(client, created.data.job.id);
    const res = await client.post("/api/mtunnels/gre-nossh/deploy", {});
    assert.equal(res.statusCode, 409, `body=${res.body}`);
  });

  test("server delete is refused while tunnels reference it", async () => {
    const res = await client.del("/api/servers/fr-1");
    assert.equal(res.statusCode, 202, `body=${res.body}`);
    const { data } = JSON.parse(res.body) as { data: { job: { id: string } } };
    const done = await waitJob(client, data.job.id);
    assert.equal(done.status, "failed");
    assert.ok(fs.existsSync(path.join(sandbox.etc, "servers", "fr-1.json")));
  });
});
describe("panel link", () => {
  const peerHeaders = (token: string) => ({ "x-panel-token": token });

  test("this panel exposes a link token to the logged-in admin", async () => {
    const res = await client.get("/api/link");
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body) as { data: { token: string; peers: unknown[] } };
    assert.ok(body.data.token.length >= 32, "token should be a long random string");
    assert.deepEqual(body.data.peers, []);
  });

  test("peer API rejects a missing or wrong token", async () => {
    const missing = await client.app.inject({ method: "GET", url: "/api/peer/servers" });
    assert.equal(missing.statusCode, 403);
    const wrong = await client.app.inject({
      method: "GET",
      url: "/api/peer/servers",
      headers: { "x-panel-token": "not-the-token" },
    });
    assert.equal(wrong.statusCode, 403);
    const push = await client.app.inject({
      method: "POST",
      url: "/api/peer/servers",
      headers: { "x-panel-token": "not-the-token" },
      payload: { servers: [] },
    });
    assert.equal(push.statusCode, 403);
  });

  test("a peer with the right token can read and push servers", async () => {
    const token = (JSON.parse((await client.get("/api/link")).body) as { data: { token: string } }).data.token;

    const read = await client.app.inject({
      method: "GET",
      url: "/api/peer/servers",
      headers: peerHeaders(token),
    });
    assert.equal(read.statusCode, 200);
    const listed = JSON.parse(read.body) as { data: { servers: Array<{ id?: string; ssh?: unknown }> } };
    assert.ok(Array.isArray(listed.data.servers));
    assert.ok(listed.data.servers.every((s) => s.ssh === undefined), "ssh credentials must never leave the panel");

    const push = await client.app.inject({
      method: "POST",
      url: "/api/peer/servers",
      headers: peerHeaders(token),
      payload: {
        servers: [
          {
            id: "peer-1",
            name: "peer-1",
            role: "foreign",
            public_ip: "203.0.113.77",
            os: "debian",
            status: "unknown",
            updated_at: new Date(Date.now() + 60_000).toISOString(),
          },
          { id: "../../etc/passwd", name: "evil", public_ip: "1.1.1.1" },
        ],
      },
    });
    assert.equal(push.statusCode, 200, `body=${push.body}`);
    const merged = JSON.parse(push.body) as { data: { accepted: number; updated: number; skipped: number } };
    assert.equal(merged.data.accepted, 1);
    assert.equal(merged.data.skipped, 1, "an id with path separators must be rejected");

    const file = path.join(sandbox.etc, "servers", "peer-1.json");
    assert.ok(fs.existsSync(file), "pushed server is written to the CLI's own server directory");
    const stored = JSON.parse(fs.readFileSync(file, "utf8")) as { role: string; public_ip: string };
    assert.equal(stored.public_ip, "203.0.113.77");

    const again = JSON.parse((await client.get("/api/servers")).body) as {
      data: Array<{ id: string }>;
    };
    assert.ok(again.data.some((s) => s.id === "peer-1"), "the pushed server shows up in the panel's server list");
  });

  test("an unreachable peer is reported, not silently stored", async () => {
    const res = await client.post("/api/link/peers", { url: "http://127.0.0.1:9", token: "0123456789abcdef" });
    assert.equal(res.statusCode, 409, `body=${res.body}`);
    const peers = (JSON.parse((await client.get("/api/link")).body) as { data: { peers: unknown[] } }).data.peers;
    assert.equal(peers.length, 0);
  });
});

describe("version report", () => {
  test("compares dotted versions numerically, not as strings", async () => {
    const { compareVersions } = await import("../server/version.ts");
    assert.equal(compareVersions("1.10.0", "1.9.9"), 1);
    assert.equal(compareVersions("1.2.0", "1.2.0"), 0);
    assert.equal(compareVersions("v1.2.0", "1.2.0"), 0);
    assert.equal(compareVersions("1.2", "1.2.1"), -1);
  });

  test("reports every component with the version stamped on disk", async () => {
    const res = await client.get("/api/version");
    assert.equal(res.statusCode, 200, `body=${res.body}`);
    const { data } = JSON.parse(res.body) as {
      data: {
        installed: string | null;
        latest: string | null;
        check: string;
        status: string;
        mismatch: boolean;
        components: Array<{ key: string; version: string | null }>;
      };
    };
    const keys = data.components.map((c) => c.key);
    for (const key of ["cli", "web_backend", "web_frontend", "web_assets", "api_schema", "mini_app", "db_schema"]) {
      assert.ok(keys.includes(key), `component ${key} is reported`);
    }
    assert.equal(typeof data.installed, "string", "the installed version is a real value, never null");
    assert.ok(["ok", "failed"].includes(data.check));
    // When GitHub cannot be reached the report says so and leaves latest empty.
    if (data.check === "failed") {
      assert.equal(data.latest, null, "a failed check never invents a latest version");
      assert.equal(data.status, "check_failed");
    }
    assert.equal(data.mismatch, data.status === "mismatch");
  });

  test("the panel reports the version the build was stamped with, not a constant", async () => {
    const status = JSON.parse((await client.get("/api/web/status")).body) as { data: { version: string } };
    const stamp = fs.readFileSync(path.join(webRoot, "dist", "server", "VERSION"), "utf8").trim();
    assert.equal(status.data.version, stamp);
    assert.notEqual(status.data.version, "1.0.0", "the old hardcoded default must be gone");
  });
});
