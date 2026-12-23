import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import test from "node:test";
import { setTimeout } from "node:timers/promises";

const require = createRequire(new URL("../../.local/supabase-pg/package.json", import.meta.url));
const { Client } = require("pg");
const database = process.env.TRAVEL_PHASE0_PG_PORT;

test("Postgres reserves one attempt across independent sessions and enforces owner disable", async () => {
  assert.match(database ?? "", /^\d{1,5}$/);
  const connections = [];
  async function connect(application_name) {
    const client = new Client({
      host: "127.0.0.1", port: Number(database), database: "postgres",
      user: "phase0_owner", application_name, connectionTimeoutMillis: 3000,
      statement_timeout: 7000,
    });
    await client.connect();
    connections.push(client);
    return client;
  }

  let simulatedCalls = 0;
  async function simulateRequest(client) {
    const { rows: [{ result }] } = await client.query("select public.phase0_reserve_inference() as result");
    if (result === "reserved") simulatedCalls++;
    return result;
  }

  async function waitForContendingQueries(observer) {
    for (let attempt = 0; attempt < 50; attempt++) {
      const { rows: [{ waiting }] } = await observer.query(
        "select count(*)::int as waiting from pg_stat_activity where application_name = 'phase0-caller' and wait_event_type = 'Lock'",
      );
      if (waiting >= 2) return;
      await setTimeout(20);
    }
    assert.fail("Independent sessions did not overlap while waiting for the gate row");
  }

  let admin;
  try {
    admin = await connect("phase0-admin");
    const observer = await connect("phase0-observer");
    const callers = await Promise.all(Array.from({ length: 8 }, () => connect("phase0-caller")));
    await admin.query("create role anon; create role authenticated; create role service_role;");
    await admin.query(await readFile(new URL("./migrations/202612220001_inference_gate.sql", import.meta.url), "utf8"));
    for (const role of ["anon", "authenticated"]) {
      await observer.query("select set_config('role', $1, false)", [role]);
      await assert.rejects(() => simulateRequest(observer), { code: "42501" });
    }
    await observer.query("reset role");
    await Promise.all(callers.map((client) => client.query("set role service_role")));
    await assert.rejects(
      () => callers[0].query("update phase0_private.inference_gate set enabled = true"),
      { code: "42501" },
    );
    assert.equal(await simulateRequest(callers[0]), "disabled");

    const gateRow = "update phase0_private.inference_gate set enabled = true where singleton";
    await admin.query("begin");
    await admin.query(gateRow);
    const contention = Promise.all(callers.map(simulateRequest));
    await waitForContendingQueries(observer);
    await admin.query("commit");
    const replies = await contention;
    assert.equal(replies.filter((reply) => reply === "reserved").length, 1);
    assert.equal(replies.filter((reply) => reply === "quota").length, 7);
    assert.equal(simulatedCalls, 1);

    await admin.query("begin");
    await admin.query("update phase0_private.inference_gate set enabled = false where singleton");
    const duringDisable = Promise.all(callers.map(simulateRequest));
    await waitForContendingQueries(observer);
    await admin.query("commit");
    assert.ok((await duringDisable).every((reply) => reply === "disabled"));
    await admin.query(gateRow);
    assert.equal(await simulateRequest(callers[0]), "quota");
    assert.equal(simulatedCalls, 1);
  } finally {
    await admin?.query("rollback").catch(() => {});
    await Promise.allSettled(connections.map((client) => client.end()));
  }
});
