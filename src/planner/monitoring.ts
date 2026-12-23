import {
  monitoringRecordSchema,
  type MonitoringRecord,
  type RunEvent,
} from "../schemas/run";

export function latencyStats(samples: readonly number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  const percentile = (fraction: number) =>
    sorted[Math.ceil(sorted.length * fraction) - 1] ?? null;
  return { count: sorted.length, p50: percentile(0.5), p95: percentile(0.95) };
}

export function summarizeHistory(history: readonly MonitoringRecord[]) {
  const outcomes = { succeeded: 0, partial: 0, failed: 0, cancelled: 0 };
  const failures: Record<string, number> = {};
  for (const record of history) {
    outcomes[record.outcome.status]++;
    for (const event of record.events ?? []) {
      if (event.status !== "failed") continue;
      const key = `${event.tool ?? event.step} / ${event.errorCode}`;
      failures[key] = (failures[key] ?? 0) + 1;
    }
  }
  return {
    outcomes,
    failures,
    latencyMs: latencyStats(history.map(({ durationMs }) => durationMs)),
  };
}

export function interruptedRun(
  mode: "guest" | "simulated" | "live",
  startedAt: string,
  durationMs: number,
  events: RunEvent[],
  reason: "cancelled" | "timeout" | "unavailable_data",
): MonitoringRecord {
  const started = events.filter(({ status }) => status === "started");
  const cached = events.filter(
    (event) => event.status === "succeeded" && event.outcome === "cached",
  ).length;
  return monitoringRecordSchema.parse({
    schemaVersion: 1,
    runId: events[0]?.runId ?? crypto.randomUUID(),
    mode,
    revision: events[0]?.revision ?? 1,
    startedAt,
    durationMs,
    events,
    counters: {
      steps: started.length,
      agentAttempts: started.filter(({ promptVersion }) => promptVersion)
        .length,
      toolExecutions: started.filter(({ tool }) => tool).length - cached,
      repairs: started.filter(({ step }) => step === "correction").length,
    },
    outcome: {
      status: reason === "cancelled" ? "cancelled" : "failed",
      reason,
    },
    usage: null,
  });
}
