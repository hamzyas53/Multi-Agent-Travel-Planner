import { expect, it } from "vitest";
import { interruptedRun, summarizeHistory } from "../../src/planner/monitoring";
import { monitoringRecordSchema, type RunEvent } from "../../src/schemas/run";
import { offlineWeather } from "../../src/tools/weather";

const at = "2027-04-12T08:00:00.000Z";
const runId = "f33143b5-3442-443c-8ddb-7616832e005d";
const base = { at, runId, mode: "simulated", revision: 1 } as const;

it("counts only work observed before cancellation and excludes cache hits", () => {
  const events: RunEvent[] = [
    { ...base, status: "started", step: "tool", tool: "search_places" },
    {
      ...base,
      status: "succeeded",
      step: "tool",
      tool: "search_places",
      durationMs: 2,
      outcome: "cached",
    },
    { ...base, status: "started", step: "tool", tool: "get_weather" },
  ];
  const summary = interruptedRun("simulated", at, 45, events, "cancelled");
  expect(summary).toMatchObject({
    runId,
    outcome: { status: "cancelled", reason: "cancelled" },
    usage: null,
    counters: { steps: 2, toolExecutions: 1, agentAttempts: 0, repairs: 0 },
  });
});

it("rejects mismatched run events and classifies normalized failures in local history", () => {
  const failed = {
    ...base,
    status: "failed",
    step: "tool",
    tool: "get_fx_rate",
    durationMs: 5,
    errorCode: "timeout",
  } as const;
  const record = interruptedRun("simulated", at, 9, [failed], "timeout");
  expect(
    monitoringRecordSchema.safeParse({ ...record, revision: 2 }).success,
  ).toBe(false);
  expect(
    monitoringRecordSchema.safeParse({
      ...record,
      events: [{ ...failed, request: "synthetic private input" }],
    }).success,
  ).toBe(false);
  expect(summarizeHistory([record])).toMatchObject({
    outcomes: { succeeded: 0, partial: 0, failed: 1, cancelled: 0 },
    failures: { "get_fx_rate / timeout": 1 },
    latencyMs: { count: 1, p50: 9, p95: 9 },
  });
});

it("labels local-only forecast dates outside the supported horizon", () => {
  const date = "2099-01-01";
  expect(
    offlineWeather({
      cityId: "athens",
      dates: { startDate: date, endDate: date },
    }),
  ).toMatchObject({
    ok: true,
    data: {
      days: [{ date, status: "unavailable", reason: "outside_coverage" }],
    },
  });
});
