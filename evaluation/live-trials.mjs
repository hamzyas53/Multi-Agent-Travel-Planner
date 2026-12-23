// Runs seven synthetic trips through the real hosted model, one per minute to respect Groq's free limits.
// node evaluation/live-trials.mjs   Uses up to 21 of the shared daily model calls. Not part of CI.
import { writeFile } from "node:fs/promises";
import { format } from "prettier";
import { createServer } from "vite";

const server = await createServer({
  server: { middlewareMode: true },
  logLevel: "error",
});
const load = (path) => server.ssrLoadModule(path);
const { createAgentPlanner } = await load("/agents/graph.ts");
const { createLiveAgents } = await load("/agents/live.ts");
const { liveAgentUrl } = await load("/app/live-config.ts");
const { getWeather } = await load("/tools/weather.ts");
const { getFxRate } = await load("/tools/fx.ts");

const calls = [];
const request = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (url !== liveAgentUrl) return request(url, init);
  const start = performance.now();
  const response = await request(url, {
    ...init,
    headers: { ...init.headers, origin: "http://127.0.0.1:5173" },
  });
  const { role, operation } = JSON.parse(init.body);
  calls.push({
    step: operation ?? role,
    status: response.status,
    ms: Math.round(performance.now() - start),
  });
  return response;
};

const euros = [1500, 2500];
const trips = [
  [
    "athens",
    "balanced",
    3,
    ["culture", "sightseeing"],
    "EUR",
    60_000,
    "EUR",
    euros,
  ],
  [
    "budapest",
    "busy",
    2,
    ["culture", "park"],
    "USD",
    50_000,
    "HUF",
    [300_000, 600_000],
  ],
  [
    "istanbul",
    "busy",
    7,
    ["sightseeing", "museum"],
    "TRY",
    9_000_000,
    "TRY",
    [50_000, 90_000],
  ],
  [
    "naples",
    "balanced",
    2,
    ["food", "culture"],
    "EUR",
    40_000,
    "EUR",
    euros,
    "indoor",
  ],
  ["zurich", "relaxed", 4, ["park"], "CHF", 90_000, "CHF", euros],
  ["paris", "busy", 5, ["museum", "sightseeing"], "GBP", 120_000, "EUR", euros],
  ["athens", "relaxed", 2, ["museum"], "EUR", 30_000, "EUR", euros, "indoor"],
];
const day = (offset) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

const runs = [];
const executedAt = new Date().toISOString();
for (const [
  cityId,
  pace,
  days,
  interests,
  currency,
  limit,
  local,
  range,
  setting,
] of trips) {
  if (runs.length) await new Promise((resolve) => setTimeout(resolve, 62_000));
  calls.length = 0;
  const live = createLiveAgents(liveAgentUrl);
  const daily = (share) => ({
    currency: local,
    per: "person",
    lowMinorUnits: range[0] * share,
    highMinorUnits: range[1] * share,
  });
  const start = performance.now();
  const { state } = await createAgentPlanner({
    mode: "live",
    agents: live.agents,
    tools: { getWeather, getFxRate },
  }).run({
    kind: "structured",
    constraints: {
      cityId,
      schedule: {
        kind: "dates",
        dates: { startDate: day(2), endDate: day(1 + days) },
      },
      partySize: 2,
      preferences: {
        interests,
        pace,
        preferIndoorsInRain: true,
        ...(setting && { setting }),
      },
      budget: {
        limit: { currency, minorUnits: limit },
        includedCategories: ["food", "local_transport"],
        dailyFoodEstimate: daily(1),
        dailyLocalTransportEstimate: daily(0.2),
      },
    },
  });
  runs.push({
    trip: `${cityId}, ${days} days, ${pace}, ${currency}`,
    status: state.status,
    plannedBy: state.fallbackReason ? "rule-based fallback" : "model",
    ...(state.fallbackReason && { fallbackReason: state.fallbackReason }),
    repairs: state.counters.repairs,
    ms: Math.round(performance.now() - start),
    usage: live.usage(),
    calls: [...calls],
  });
  console.log(JSON.stringify(runs.at(-1)));
}
await server.close();
await writeFile(
  "evaluation/results/live-trials.json",
  await format(JSON.stringify({ executedAt, runs }), { parser: "json" }),
);
