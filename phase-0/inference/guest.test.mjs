import assert from "node:assert/strict";
import test from "node:test";
import { MODEL } from "../worker/handler.mjs";
import { prepareGuestSmoke } from "./guest.mjs";

function fixture({ signedIn = false, isTemp = true, subscribed = false,
  remaining = 1000, outputPrice = 0, listed = true } = {}) {
  let calls = 0;
  let signIns = 0;
  const puter = {
    auth: {
      isSignedIn: () => signedIn,
      async signIn(options) {
        assert.deepEqual(options, { attempt_temp_user_creation: true });
        signedIn = true;
        signIns++;
      },
      async getUser() { return { is_temp: isTemp, subscribed }; },
      async getMonthlyUsage() {
        return { allowanceInfo: { monthUsageAllowance: 1000, remaining: remaining - calls } };
      },
    },
    ai: {
      async listModels(provider) {
        assert.equal(provider, "openrouter");
        return listed ? [{ id: MODEL, input_cost_key: "input", output_cost_key: "output",
          costs: { input: 0, output: outputPrice } }] : [];
      },
      async chat() {
        calls++;
        return { message: { content: '{"tool":"search_places","city":"Athens"}' }, usage: { cost: 0 } };
      },
    },
  };
  return { guest: prepareGuestSmoke(puter), calls: () => calls, signIns: () => signIns };
}

test("guest smoke verifies the anonymous account and price before spending a single attempt", async () => {
  const { guest, calls, signIns } = fixture();
  await assert.rejects(() => guest.run());
  assert.equal((await guest.preflight()).ready, true);
  const result = await guest.run();
  assert.equal(result.valid, true);
  assert.equal(result.costMicrocents, 0);
  assert.equal(result.allowanceDeltaMicrocents, 1);
  await assert.rejects(() => guest.run());
  assert.equal(calls(), 1);
  assert.equal(signIns(), 1);
});

test("guest smoke refuses existing sessions, paid and permanent users, unknown allowance and nonfree routes", async () => {
  for (const options of [{ signedIn: true }, { isTemp: false }, { subscribed: true },
    { remaining: 0 }, { remaining: 1001 }, { outputPrice: 1 }, { listed: false }]) {
    const { guest, calls } = fixture(options);
    assert.equal((await guest.preflight()).ready, false);
    await assert.rejects(() => guest.run());
    assert.equal(calls(), 0);
  }
});
