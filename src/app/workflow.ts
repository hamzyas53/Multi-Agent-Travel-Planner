import type { createSimulatedPlanner } from "../agents/graph";
import { planGuest } from "../planner/guest";
import { waitFor } from "../planner/wait";
import { failure } from "../schemas/errors";
import { offlineWeather } from "../tools/weather";
import { monitoringRecordSchema, type RunEvent } from "../schemas/run";
import type { TripRequest } from "../schemas/trip";
import type { Mode, Scenario } from "./TripForm";

const unavailable = () => failure("unavailable_data");

export function createWorkflow() {
  let simulator: ReturnType<typeof createSimulatedPlanner> | undefined;
  let lastScenario: Scenario | undefined;

  async function run(
    request: TripRequest,
    mode: Mode,
    scenario: Scenario,
    usePublicData: boolean,
    signal: AbortSignal,
    onEvent: (event: RunEvent) => void,
  ) {
    if (mode === "guest") {
      simulator = undefined;
      return planGuest(
        request,
        usePublicData
          ? undefined
          : {
              getWeather: offlineWeather,
              getFxRate: unavailable,
            },
        { signal, onEvent },
      );
    }
    const { createSimulatedPlanner } = await waitFor(
      () => import("../agents/graph"),
      signal,
    );
    signal.throwIfAborted();
    if (
      !simulator ||
      lastScenario !== scenario ||
      (scenario === "clarification" &&
        simulator.current()?.status !== "awaiting_clarification")
    ) {
      let ask = scenario === "clarification";
      const { simulatedAgents } = await waitFor(
        () => import("../agents/simulated-fixtures"),
        signal,
      );
      signal.throwIfAborted();
      simulator = createSimulatedPlanner({
        agents: {
          coordinator: (input, signal) => {
            if (!ask) return simulatedAgents.coordinator(input, signal);
            ask = false;
            return {
              role: "coordinator",
              decision: {
                kind: "clarify",
                clarification: {
                  status: "required",
                  fields: ["dates"],
                  question:
                    "Confirm the destination-local dates, then continue the simulation.",
                },
              },
            };
          },
          ...(scenario === "fallback" && {
            itinerary: ({ operation }) => ({
              role: operation === "draft" ? "itinerary" : "repair",
              proposal: { days: [] },
            }),
          }),
        },
      });
    }
    lastScenario = scenario;
    const runner = simulator;
    const cancel = () => runner.cancel();
    signal.addEventListener("abort", cancel, { once: true });
    const startedAt = new Date().toISOString();
    const start = performance.now();
    try {
      const previous = runner.current();
      const result = await ((previous &&
        runner.resume(previous, request, onEvent)) ??
        runner.run(request, onEvent));
      const { state } = result;
      const status =
        state.status === "awaiting_review" || state.status === "successful"
          ? "succeeded"
          : state.status === "cancelled" || state.status === "failed"
            ? state.status
            : "partial";
      return {
        ...result,
        clarification:
          state.clarification.status === "required"
            ? state.clarification
            : undefined,
        status: state.status,
        summary: monitoringRecordSchema.parse({
          schemaVersion: 1,
          runId: state.runId,
          mode,
          revision: state.revision,
          startedAt,
          durationMs: Math.max(0, Math.round(performance.now() - start)),
          counters: state.counters,
          outcome:
            status === "succeeded"
              ? { status }
              : {
                  status,
                  reason:
                    state.failure?.error.code ??
                    state.fallbackReason ??
                    (state.clarification.status === "required"
                      ? "invalid_input"
                      : "unavailable_data"),
                },
          usage: null,
          events: result.events,
        }),
      };
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  }

  return {
    run,
    approve: (runId: string, revision: number) =>
      simulator?.approve({ runId, revision }),
  };
}
