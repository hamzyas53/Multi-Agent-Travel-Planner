import assert from "node:assert/strict";
import test from "node:test";
import { ATTEMPT_KEY, ENABLE_KEY, handle, MAX_BYTES, MODEL } from "./handler.mjs";
import { planOrGuest } from "../browser/fallback.mjs";

const origin = "https://portfolio.example";
const valid = { role: "coordinator", city: "Athens", interest: "museum" };

function post(body = JSON.stringify(valid), headers = {}) {
  return new Request("https://mock-worker.example/agent-step", {
    method: "POST", headers: { "content-type": "application/json", ...headers },
    body, duplex: "half",
  });
}

function fixture() {
  const values = new Map([[ENABLE_KEY, true]]);
  let attempts = 0;
  return {
    origin, values,
    kv: {
      async get(key) { return values.get(key); },
      async incr(key, amount) {
        await new Promise((resolve) => setImmediate(resolve));
        const next = (values.get(key) ?? 0) + amount;
        values.set(key, next);
        return next;
      },
    },
    async mockInference(model, input) {
      assert.equal(model, MODEL);
      assert.deepEqual(input, valid);
      attempts++;
    },
    count: () => attempts,
  };
}

test("fixed fields, content type and streamed byte cap are checked before KV", async () => {
  const env = fixture();
  for (const input of [
    { ...valid, prompt: "free-form" }, { ...valid, model: "other-model" },
    { ...valid, city: "London" }, { ...valid, role: "repair" },
    { ...valid, interest: ["museum"] }, null,
  ]) assert.equal((await handle(post(JSON.stringify(input)), env)).status, 400);
  assert.equal((await handle(post("{"), env)).status, 400);
  assert.equal((await handle(post(undefined, { "content-type": "text/plain" }), env)).status, 415);
  const stream = new ReadableStream({ start(controller) {
    controller.enqueue(new Uint8Array(MAX_BYTES));
    controller.enqueue(new Uint8Array(1));
    controller.close();
  } });
  assert.equal((await handle(post(stream), env)).status, 413);
  assert.equal(env.values.has(ATTEMPT_KEY), false);
  assert.equal(env.count(), 0);
});

test("preflight and POST headers support the allowed origin and reject other browser origins", async () => {
  const env = fixture();
  const options = new Request("https://mock-worker.example/agent-step", {
    method: "OPTIONS", headers: { origin, "access-control-request-method": "POST" },
  });
  const preflight = await handle(options, env);
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), origin);
  assert.equal(preflight.headers.get("access-control-allow-headers"), "Content-Type");
  assert.equal((await handle(post(undefined, { origin: "https://elsewhere.example" }), env)).status, 403);
  assert.equal((await handle(post(undefined, { origin }), env)).headers.get("access-control-allow-origin"), origin);
  assert.equal(env.count(), 1);
});

test("24 concurrent calls, including 12 direct requests without Origin, share one reservation", async () => {
  const env = fixture();
  const responses = await Promise.all(Array.from({ length: 24 }, (_, index) =>
    handle(post(undefined, index % 2 ? { origin } : {}), env)));
  assert.equal(responses.filter(({ status }) => status === 200).length, 1);
  assert.equal(responses.filter(({ status }) => status === 429).length, 23);
  assert.equal(env.count(), 1);
  assert.equal((await handle(post(), { ...env })).status, 429);
});

test("disable gate prevents work before reservation and again after reservation", async () => {
  const env = fixture();
  env.values.delete(ENABLE_KEY);
  assert.equal((await handle(post(), env)).status, 503);
  assert.equal(env.values.has(ATTEMPT_KEY), false);
  env.values.set(ENABLE_KEY, true);
  const increment = env.kv.incr;
  env.kv.incr = async (...args) => {
    const ticket = await increment(...args);
    env.values.set(ENABLE_KEY, false);
    return ticket;
  };
  assert.equal((await handle(post(), env)).status, 503);
  assert.equal(env.values.get(ATTEMPT_KEY), 1);
  assert.equal(env.count(), 0);
});

test("an ambiguous, failed or invalid reservation fails closed", async () => {
  const env = fixture();
  const increment = env.kv.incr;
  for (const result of [NaN, 0, "1"]) {
    env.kv.incr = async () => result;
    assert.equal((await handle(post(), env)).status, 503);
  }
  env.kv.incr = async (...args) => {
    await increment(...args);
    throw new Error("Write outcome unknown");
  };
  assert.equal((await handle(post(), env)).status, 503);
  env.kv.incr = increment;
  assert.equal((await handle(post(), env)).status, 429);
  assert.equal(env.count(), 0);
});

test("a failed mock is charged one attempt and is never retried", async () => {
  const env = fixture();
  env.mockInference = async () => { throw new Error("provider internal detail"); };
  const failed = await handle(post(), env);
  assert.equal(failed.status, 502);
  assert.deepEqual(await failed.json(), { code: "model-unavailable" });
  assert.equal((await handle(post(), env)).status, 429);
});

test("guest handles each fault without calling another inference provider", async () => {
  const date = "2026-12-23";
  const fail = async () => { throw new Error("simulated network failure"); };
  const cases = [
    ["quota", () => ({ status: 402 }), () => [date], 1],
    ["quota", () => ({ status: 429 }), () => [date], 1],
    ["model-unavailable", () => ({ status: 502, code: "model-unavailable" }), () => [date], 1],
    ["worker-error", () => ({ status: 503 }), () => [date], 1],
    ["worker-error", fail, () => [date], 1],
    ["public-api-error", fail, fail, 0],
    ["unsupported-date", fail, () => ["2026-12-22"], 0],
  ];
  for (const [reason, agent, forecast, calls] of cases) {
    let attempts = 0;
    const result = await planOrGuest(() => { attempts++; return agent(); }, forecast, date);
    assert.deepEqual(result, { mode: "guest", reason, activities: ["synthetic-museum"] });
    assert.equal(attempts, calls);
  }
});
