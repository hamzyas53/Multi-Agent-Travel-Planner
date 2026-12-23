import type { createAgentPlanner } from "../agents/graph";
import type { createLiveAgents } from "../agents/live";
import { planGuest } from "../planner/guest";
import { waitFor } from "../planner/wait";
import { failure } from "../schemas/errors";
import { getFxRate } from "../tools/fx";
import { getWeather, offlineWeather } from "../tools/weather";
import { monitoringRecordSchema, type RunEvent } from "../schemas/run";
import type { TripRequest } from "../schemas/trip";
import { liveAgentUrl } from "./live-config";
import type { Mode, Scenario } from "./TripForm";

const unavailable = () => failure("unavailable_data");

export function createWorkflow() {
  let planner: ReturnType<typeof createAgentPlanner> | undefined;
  let lastScenario: Scenario | undefined;
  let lastMode: Mode | undefined;

  async function run(
    request: TripRequest,
    mode: Mode,
    scenario: Scenario,
    usePublicData: boolean,
    signal: AbortSignal,
    onEvent: (event: RunEvent) => void,
  ) {
    if (mode === "guest") {
      planner = undefined;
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
    const { createAgentPlanner } = await waitFor(
      () => import("../agents/graph"),
      signal,
    );
    signal.throwIfAborted();
    let live: ReturnType<typeof createLiveAgents> | undefined;
    if (mode === "live") {
      const { createLiveAgents } = await waitFor(
        () => import("../agents/live"),
        signal,
      );
      signal.throwIfAborted();
      live = createLiveAgents(liveAgentUrl);
      planner = createAgentPlanner({
        mode,
        agents: live.agents,
        tools: usePublicData ? { getWeather, getFxRate } : undefined,
      });
    } else if (
      !planner ||
      lastMode !== mode ||
      lastScenario !== scenario ||
      (scenario === "clarification" &&
        planner.current()?.status !== "awaiting_clarification")
    ) {
      let ask = scenario === "clarification";
      const { simulatedAgents } = await waitFor(
        () => import("../agents/simulated-fixtures"),
        signal,
      );
      signal.throwIfAborted();
      planner = createAgentPlanner({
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
    lastMode = mode;
    lastScenario = scenario;
    const runner = planner;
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
          usage: live?.usage() ?? null,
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
      planner?.approve({ runId, revision }),
  };
}
