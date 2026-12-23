import { MODEL } from "../worker/handler.mjs";

export const PROVIDER = "openrouter";
const prompt = 'Synthetic Athens trip: a visitor wants one museum suggestion. Choose the best tool from search_places and get_weather. Set city to Athens. Return only the JSON object with tool and city.';

export function prepareSmoke(puter) {
  let attempted = false;
  return async function run({ allowanceChecked, freeRouteChecked }) {
    if (!allowanceChecked || !freeRouteChecked || !puter.auth.isSignedIn() || attempted) {
      throw new Error("Signed-in account, current allowance and verified free route required for one attempt");
    }
    attempted = true;
    const timestamp = new Date().toISOString();
    const start = performance.now();
    const details = { timestamp, model: MODEL, provider: PROVIDER };
    try {
      const response = await puter.ai.chat(prompt, {
        model: MODEL, provider: PROVIDER, fallback: false, max_tokens: 256, stream: false,
        reasoning_effort: "none", signal: AbortSignal.timeout(30_000),
      });
      const content = response.message?.content;
      let valid = false;
      try {
        if (typeof content === "string" && content.length <= 512) {
          const data = JSON.parse(content);
          valid = data?.tool === "search_places" && data.city === "Athens" &&
            Object.keys(data).length === 2;
        }
      } catch {
        // Invalid JSON is reported as a failed validation, with no retry.
      }
      const usage = response.usage ?? {};
      const normalized = response.usageDetails ?? {};
      const tokens = (...values) => values.find(Number.isSafeInteger) ?? null;
      return { ...details, latencyMs: Math.round(performance.now() - start),
        modelReported: response.model === MODEL ? "exact-match" : response.model ? "different-id" : null,
        valid, result: valid ? { tool: "search_places", city: "Athens" } : null,
        promptTokens: tokens(normalized.inputTokens, usage.prompt_tokens, usage.input_tokens),
        completionTokens: tokens(normalized.outputTokens, usage.completion_tokens, usage.output_tokens),
        totalTokens: tokens(usage.total_tokens, normalized.totalTokens),
        costMicrocents: tokens(usage.cost),
      };
    } catch (error) {
      const code = error?.code ?? error?.error?.code ?? error?.name;
      return { ...details, latencyMs: Math.round(performance.now() - start), valid: false,
        code: typeof code === "string" && /^[a-z_0-9-]{1,60}$/i.test(code) ? code : "request-failed" };
    }
  };
}
