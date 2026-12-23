import assert from "node:assert/strict";
import { createServer } from "node:http";
import { Readable } from "node:stream";
import { ATTEMPT_KEY, ENABLE_KEY, handle } from "../worker/handler.mjs";

export async function checkMockHttp(page, origin) {
  const values = new Map();
  let calls = 0;
  const env = {
    origin,
    kv: {
      async get(key) { return values.get(key); },
      async incr(key, amount) {
        const next = (values.get(key) ?? 0) + amount;
        values.set(key, next);
        return next;
      },
    },
    async mockInference() { calls++; },
  };
  const server = createServer(async (message, reply) => {
    const body = message.method === "POST" ? Readable.toWeb(message) : undefined;
    try {
      const response = await handle(new Request(`http://localhost${message.url}`, {
        method: message.method, headers: message.headers, body, duplex: "half",
      }), env);
      reply.writeHead(response.status, Object.fromEntries(response.headers));
      reply.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      reply.writeHead(500).end();
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  try {
    const endpoint = `http://127.0.0.1:${server.address().port}/agent-step`;
    const options = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ role: "coordinator", city: "Athens", interest: "museum" }),
    };
    const browserPost = () => page.evaluate(async ({ endpoint, options }) => {
      const response = await fetch(endpoint, { ...options, credentials: "omit" });
      return [response.status, await response.json()];
    }, { endpoint, options });
    assert.deepEqual(await browserPost(), [503, { code: "disabled" }]);
    assert.equal(values.has(ATTEMPT_KEY), false);
    values.set(ENABLE_KEY, true);
    const statuses = await Promise.all([
      browserPost().then(([status]) => status),
      ...Array.from({ length: 12 }, async () => {
        const response = await fetch(endpoint, options);
        await response.arrayBuffer();
        return response.status;
      }),
    ]);
    assert.equal(statuses.filter((status) => status === 200).length, 1);
    assert.equal(statuses.filter((status) => status === 429).length, 12);
    assert.equal(calls, 1);
    values.set(ENABLE_KEY, false);
    assert.deepEqual(await browserPost(), [503, { code: "disabled" }]);
    console.log("PASS: local HTTP mock CORS, browser plus 12 direct requests, one admission, immediate disable");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}
