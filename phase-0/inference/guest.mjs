import { MODEL } from "../worker/handler.mjs";
import { prepareSmoke, PROVIDER } from "./smoke.mjs";

async function readAllowance(puter) {
  const { allowanceInfo } = await puter.auth.getMonthlyUsage();
  return {
    limitMicrocents: allowanceInfo?.monthUsageAllowance ?? null,
    remainingMicrocents: allowanceInfo?.remaining ?? null,
  };
}

export function prepareGuestSmoke(puter) {
  const runSmoke = prepareSmoke(puter);
  let started = false;
  let before;
  return {
    async preflight() {
      if (started || puter.auth.isSignedIn()) {
        return { ready: false, reason: "fresh-signed-out-context-required" };
      }
      started = true;
      await puter.auth.signIn({ attempt_temp_user_creation: true });
      const user = await puter.auth.getUser();
      if (user.is_temp !== true || user.subscribed !== false || user.teamPolicy) {
        return { ready: false, reason: "temporary-unsubscribed-session-required" };
      }
      const allowance = await readAllowance(puter);
      if (
        !Number.isFinite(allowance.limitMicrocents) || allowance.limitMicrocents <= 0 ||
        !Number.isFinite(allowance.remainingMicrocents) || allowance.remainingMicrocents <= 0 ||
        allowance.remainingMicrocents > allowance.limitMicrocents
      ) {
        return { ready: false, reason: "monthly-allowance-unverified", allowance };
      }
      const catalogue = await puter.ai.listModels(PROVIDER);
      const model = catalogue.find((item) =>
        item.id === MODEL || item.puterId === `${PROVIDER}:${MODEL}`);
      if (
        !model || model.costs?.[model.input_cost_key] !== 0 ||
        model.costs?.[model.output_cost_key] !== 0
      ) {
        return { ready: false, reason: "free-model-unverified", allowance };
      }
      before = await readAllowance(puter);
      if (
        before.limitMicrocents !== allowance.limitMicrocents ||
        !Number.isFinite(before.remainingMicrocents) || before.remainingMicrocents <= 0 ||
        before.remainingMicrocents > before.limitMicrocents
      ) {
        before = undefined;
        return { ready: false, reason: "monthly-allowance-unverified" };
      }
      return { ready: true, temporary: true, subscribed: false, model: MODEL, provider: PROVIDER,
        inputPrice: 0, outputPrice: 0, before };
    },
    async run() {
      if (!before) throw new Error("Verified guest preflight required");
      const baseline = before;
      before = undefined;
      const result = await runSmoke({ allowanceChecked: true, freeRouteChecked: true });
      const after = await readAllowance(puter).catch(() => null);
      const beforeRemaining = baseline.remainingMicrocents;
      const afterRemaining = after?.remainingMicrocents;
      const allowanceDeltaMicrocents =
        after?.limitMicrocents === baseline.limitMicrocents && Number.isFinite(afterRemaining)
          ? beforeRemaining - afterRemaining : null;
      return { ...result, before: baseline, after, allowanceDeltaMicrocents };
    },
  };
}
