import assert from "node:assert/strict";
import test from "node:test";
import { prepareSmoke, PROVIDER } from "./smoke.mjs";
import { MODEL } from "../worker/handler.mjs";

test("owner smoke requires guard confirmation, pins route, permits one call, and reports sanitized usage", async () => {
  let signedIn = false;
  let calls = 0;
  const checks = { allowanceChecked: true, freeRouteChecked: true };
  const run = prepareSmoke({
    auth: { isSignedIn: () => signedIn },
    ai: { async chat(prompt, options) {
      calls++;
      assert.ok(prompt.includes("Synthetic Athens"));
      assert.equal(options.model, MODEL);
      assert.equal(options.provider, PROVIDER);
      assert.equal(options.fallback, false);
      assert.equal(options.max_tokens, 256);
      return { model: MODEL, message: { content: '{"tool":"search_places","city":"Athens"}' },
        usageDetails: { inputTokens: 31, outputTokens: 9, totalTokens: 40 } };
    } },
  });
  await assert.rejects(() => run(checks));
  signedIn = true;
  await assert.rejects(() => run({ ...checks, freeRouteChecked: false }));
  assert.equal(calls, 0);
  const result = await run(checks);
  assert.equal(result.valid, true);
  assert.equal(result.totalTokens, 40);
  await assert.rejects(() => run(checks));
  assert.equal(calls, 1);
});
