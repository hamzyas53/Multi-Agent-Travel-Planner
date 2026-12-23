// Runs the usage limit migration on a throwaway local PostgreSQL. Optional, not part of CI.
// Needs the packages in .local/supabase-pg described in docs/phase-0-handoff.md.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const packages = path.join(root, ".local/supabase-pg");
const { Client } = createRequire(path.join(packages, "package.json"))("pg");
const bin = path.join(
  packages,
  "node_modules/@embedded-postgres/windows-x64/native/bin",
);
const run = (name, args) =>
  execFileSync(path.join(bin, name), args, { stdio: "ignore" });

const port = await new Promise((resolve) => {
  const server = createServer().listen(0, "127.0.0.1", () => {
    const { port } = server.address();
    server.close(() => resolve(port));
  });
});
const cluster = await mkdtemp(path.join(root, ".local/gate-pg-"));
const data = path.join(cluster, "data");
const clients = [];
async function connect() {
  const client = new Client({
    host: "127.0.0.1",
    port,
    database: "postgres",
    user: "gate_owner",
    statement_timeout: 7000,
  });
  await client.connect();
  clients.push(client);
  return client;
}
const reserve = async (client) =>
  (await client.query("select public.reserve_agent_attempt() as result"))
    .rows[0].result;

run("initdb.exe", [
  "-D",
  data,
  "-U",
  "gate_owner",
  "-A",
  "trust",
  "--no-locale",
  "--encoding",
  "UTF8",
]);
run("pg_ctl.exe", [
  "-D",
  data,
  "-l",
  path.join(cluster, "log"),
  "-o",
  `-h 127.0.0.1 -p ${port}`,
  "-w",
  "start",
]);
try {
  const owner = await connect();
  // Supabase grants new functions to its API roles by default. Copy that so the revoke is really tested.
  await owner.query(`create role anon; create role authenticated; create role service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;`);
  await owner.query(
    await readFile(
      path.join(root, "supabase/migrations/20261224000000_agent_gate.sql"),
      "utf8",
    ),
  );
  const visitor = await connect();
  for (const role of ["anon", "authenticated"]) {
    await visitor.query(`set role ${role}`);
    await assert.rejects(reserve(visitor), { code: "42501" });
    await assert.rejects(visitor.query("select * from agent_private.gate"), {
      code: "42501",
    });
  }

  const servers = await Promise.all(Array.from({ length: 12 }, connect));
  for (const server of servers) await server.query("set role service_role");
  await assert.rejects(
    servers[0].query("update agent_private.gate set enabled = true"),
    { code: "42501" },
  );
  assert.equal(await reserve(servers[0]), "disabled");

  await owner.query(
    "update agent_private.gate set enabled = true, daily_limit = 5",
  );
  const results = await Promise.all(servers.map(reserve));
  assert.equal(results.filter((result) => result === "reserved").length, 5);
  assert.equal(results.filter((result) => result === "quota").length, 7);

  // A new day resets the daily limit. The monthly limit still counts earlier days.
  await owner.query(
    "update agent_private.usage set day = date_trunc('month', day)::date",
  );
  const sameDay = new Date().getUTCDate() === 1;
  assert.equal(await reserve(servers[0]), sameDay ? "quota" : "reserved");
  await owner.query(
    "update agent_private.gate set daily_limit = 100, monthly_limit = 6",
  );
  if (sameDay) assert.equal(await reserve(servers[0]), "reserved");
  assert.equal(await reserve(servers[0]), "quota");

  await owner.query(
    "update agent_private.gate set enabled = false, monthly_limit = 600",
  );
  assert.equal(await reserve(servers[0]), "disabled");
  console.log(
    "PASS usage limit: roles, concurrency, daily and monthly limits, off switch",
  );
} finally {
  await Promise.allSettled(clients.map((client) => client.end()));
  run("pg_ctl.exe", ["-D", data, "-m", "fast", "-w", "stop"]);
  await rm(cluster, { recursive: true, force: true });
}
