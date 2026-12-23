export const MODEL = "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free";
export const ENABLE_KEY = "phase0:mock:enabled";
export const ATTEMPT_KEY = "phase0:mock:one-shot";
export const PATH = "/agent-step";
export const MAX_BYTES = 256;
const cities = new Set(["Istanbul", "Budapest", "Naples", "Athens", "Zurich", "Paris"]);
const interests = new Set(["museum", "park"]);

async function readInput(request) {
  if (!request.body) return { status: 400 };
  if (Number(request.headers.get("content-length")) > MAX_BYTES) return { status: 413 };
  const bytes = new Uint8Array(MAX_BYTES);
  const reader = request.body.getReader();
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.length > MAX_BYTES) {
        void reader.cancel().catch(() => {});
        return { status: 413 };
      }
      bytes.set(value, size);
      size += value.length;
    }
    const input = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size)));
    if (
      input?.role === "coordinator" && cities.has(input.city) && interests.has(input.interest) &&
      Object.keys(input).length === 3
    ) return { input };
    return { status: 400 };
  } catch {
    return { status: 400 };
  } finally {
    reader.releaseLock();
  }
}

export async function handle(request, { origin, kv, mockInference }) {
  const caller = request.headers.get("origin");
  const headers = { "cache-control": "no-store", vary: "Origin" };
  if (caller === origin) headers["access-control-allow-origin"] = origin;
  const reply = (status, code) => Response.json({ code }, { status, headers });

  if (new URL(request.url).pathname !== PATH) return reply(404, "not-found");
  if (caller && caller !== origin) return reply(403, "origin");
  if (request.method === "OPTIONS") {
    if (caller !== origin || request.headers.get("access-control-request-method") !== "POST") {
      return reply(403, "preflight");
    }
    return new Response(null, { status: 204, headers: {
      ...headers, "access-control-allow-methods": "POST", "access-control-allow-headers": "Content-Type",
    } });
  }
  if (request.method !== "POST") return reply(405, "method");
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return reply(415, "content-type");
  }
  const validated = await readInput(request);
  if (!validated.input) return reply(validated.status, "invalid-input");

  try {
    if (await kv.get(ENABLE_KEY) !== true) return reply(503, "disabled");
    // Mock only: Puter does not guarantee unique increment results across locations.
    const ticket = await kv.incr(ATTEMPT_KEY, 1);
    if (!Number.isSafeInteger(ticket) || ticket < 1) return reply(503, "reservation-failed");
    if (ticket > 1) return reply(429, "quota");
    if (await kv.get(ENABLE_KEY) !== true) return reply(503, "disabled");
  } catch {
    return reply(503, "reservation-failed");
  }

  try {
    await mockInference(MODEL, validated.input);
    return Response.json({ mode: "mock", tool: "search_places" }, { headers });
  } catch {
    return reply(502, "model-unavailable");
  }
}
