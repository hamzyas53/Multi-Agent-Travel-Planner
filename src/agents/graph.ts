import { Annotation, END, START, StateGraph } from "@langchain/langgraph/web";
import type { z } from "zod";
import { failure, type errorCodeSchema } from "../schemas/errors";
import {
  coordinatorResponseSchema,
  itineraryResponseSchema,
  maxAgentAttempts,
  repairResponseSchema,
  type promptVersionSchema,
} from "../schemas/planner";
import {
  executionDeadlineMs,
  runEventSchema,
  simulatedStateSchema,
  type SimulatedState,
} from "../schemas/run";
import { maxToolExecutions } from "../schemas/tools";
import {
  dataOutcome,
  executeDataOperation,
  withEvidence,
  type DataOperation,
  type DataResult,
  type PlannerTools,
} from "../planner/coordinator";
import { requiredFxBases } from "../planner/evidence";
import { processTripInput } from "../planner/input";
import { buildItinerary, type Draft } from "../planner/itinerary";
import { validateItinerary } from "../planner/validate";
import { waitFor } from "../planner/wait";
import { resolveDestination } from "../tools/catalog";
import { calculateBudget } from "../tools/budget";
import { offlineWeather } from "../tools/weather";
import {
  failedCheck,
  groundProposal,
  validateToolPlan,
  type Proposal,
} from "./contracts";
import { simulatedAgents, type SimulatedAgents } from "./simulated-fixtures";

export { executionDeadlineMs } from "../schemas/run";
const annotation = Annotation.Root({ run: Annotation<SimulatedState>() });
type Event = z.infer<typeof runEventSchema>;
type ErrorCode = z.infer<typeof errorCodeSchema>;
type PromptVersion = z.infer<typeof promptVersionSchema>;
type Mark =
  | Pick<Extract<Event, { status: "succeeded" }>, "outcome" | "reason">
  | { code: ErrorCode };
type SearchResult = Extract<DataResult, { name: "search_places" }>;
export type SimulatedRunResult = { state: SimulatedState; events: Event[] };
type RevisionKey = Pick<SimulatedState, "runId" | "revision">;
type Options = {
  agents?: Partial<SimulatedAgents>;
  tools?: PlannerTools;
  onEvent?: (event: Event) => void;
};

const unavailable = () => failure("unavailable_data");

function begin(
  record: (event: Event) => void,
  run: SimulatedState,
  step: Event["step"],
  tags: Pick<Event, "tool" | "promptVersion"> = {},
) {
  const { runId, revision, mode } = run;
  const fields = { runId, revision, mode, step, ...tags };
  const start = performance.now();
  run.counters.steps++;
  record(
    runEventSchema.parse({
      ...fields,
      status: "started",
      at: new Date().toISOString(),
    }),
  );
  return (mark: Mark = {}) => {
    record(
      runEventSchema.parse({
        ...fields,
        durationMs: Math.max(0, Math.round(performance.now() - start)),
        at: new Date().toISOString(),
        ...("code" in mark
          ? { status: "failed", errorCode: mark.code }
          : { status: "succeeded", ...mark }),
      }),
    );
  };
}

function ready(run: SimulatedState) {
  return (
    run.validation?.status === "passed" &&
    run.budget?.status === "within_budget" &&
    !run.validation.issues.some(({ code }) => code === "incomplete_schedule")
  );
}

async function execute(
  input: unknown,
  initial: SimulatedState,
  controller: AbortController,
  options: Options,
  catalogCache: Map<string, SearchResult>,
  publish: (run: SimulatedState) => void,
): Promise<SimulatedRunResult> {
  const { signal } = controller;
  const deadline = performance.now() + executionDeadlineMs;
  const timer = setTimeout(
    () => controller.abort("timeout"),
    executionDeadlineMs,
  );
  const events: Event[] = [];
  function record(event: Event) {
    events.push(event);
    options.onEvent?.(event);
  }
  const agents = { ...simulatedAgents, ...options.agents };
  const tools = {
    searchPlaces: options.tools?.searchPlaces,
    getWeather: options.tools?.getWeather ?? offlineWeather,
    getFxRate: options.tools?.getFxRate ?? unavailable,
  };
  let latest = initial;
  let confirmed:
    | Extract<ReturnType<typeof processTripInput>, { status: "confirmed" }>
    | undefined;
  let selections: DataOperation[] = [];
  let proposal: Proposal | undefined;
  let replyFailure: ErrorCode | undefined;

  function guard() {
    if (performance.now() >= deadline) controller.abort("timeout");
    signal.throwIfAborted();
  }
  function stopCode(): ErrorCode {
    return signal.reason === "timeout"
      ? "timeout"
      : signal.aborted
        ? "cancelled"
        : "invalid_response";
  }
  function setCurrent(run: SimulatedState) {
    latest = run;
    publish(run);
  }
  function node(
    step: Event["step"],
    act: (run: SimulatedState) => Mark | Promise<Mark>,
    promptVersion?: PromptVersion,
  ) {
    return async ({ run }: { run: SimulatedState }) => {
      guard();
      const next = { ...run, stage: step, counters: { ...run.counters } };
      setCurrent(next);
      const finished = begin(
        record,
        next,
        step,
        promptVersion ? { promptVersion } : {},
      );
      try {
        const outcome = await act(next);
        guard();
        finished(outcome);
      } catch (error) {
        finished({ code: stopCode() });
        throw error;
      }
      return { run: next };
    };
  }

  async function invoke(run: SimulatedState, reply: () => unknown) {
    if (run.counters.agentAttempts >= maxAgentAttempts) return undefined;
    run.counters.agentAttempts++;
    try {
      return await waitFor(reply, signal);
    } catch {
      guard();
      return undefined;
    }
  }

  function calculate(
    run: SimulatedState,
    args: Parameters<typeof calculateBudget>[0],
  ) {
    guard();
    if (run.counters.toolExecutions >= maxToolExecutions)
      return failure("constraint_validation_failed");
    run.counters.toolExecutions++;
    const end = begin(record, run, "budget", { tool: "calculate_budget" });
    const result = calculateBudget(args);
    end(
      result.ok
        ? {
            outcome:
              result.data.status === "incomplete" ? "incomplete" : "available",
          }
        : result.error,
    );
    return result;
  }

  function check(run: SimulatedState, draft: Draft) {
    const checked = validateItinerary(
      draft,
      confirmed!.confirmedTrip,
      run.evidence,
      undefined,
      (args) => calculate(run, args),
    );
    run.validation = checked.validation;
    run.budget = checked.budget;
    run.candidate = checked.validation.status === "passed" ? draft : undefined;
    return checked.validation.status === "passed"
      ? ({ outcome: "passed" } as const)
      : ({ code: "constraint_validation_failed" } as const);
  }

  async function draft(
    run: SimulatedState,
    operation: "draft" | "repair",
  ): Promise<Mark> {
    const { confirmedTrip: trip, destination } = confirmed!;
    const coordinates = destination.coordinates;
    const evidence = structuredClone(run.evidence);
    const context = {
      trip: structuredClone(trip),
      evidence,
      coordinates: structuredClone(coordinates),
    };
    const request =
      operation === "draft"
        ? ({ ...context, operation } as const)
        : ({
            ...context,
            operation,
            issues: structuredClone(
              run.validation!.issues.filter(
                (issue) =>
                  issue.severity === "error" && issue.correctionPossible,
              ),
            ),
            proposal: structuredClone(proposal),
          } as const);
    const schema =
      operation === "draft" ? itineraryResponseSchema : repairResponseSchema;
    const raw = await invoke(run, () => agents.itinerary(request, signal));
    const parsed = schema.safeParse(raw);
    if (parsed.success) {
      proposal = parsed.data.proposal;
      replyFailure = undefined;
      return { outcome: "available" };
    }
    proposal = undefined;
    replyFailure =
      raw === undefined ? "unavailable_inference" : "invalid_response";
    run.validation = failedCheck(
      "invalid_schema",
      "The simulated itinerary reply has an invalid structure.",
      parsed.error.issues.some(
        ({ path }) => path[0] === "proposal" && path[1] === "days",
      ),
    );
    return { code: replyFailure };
  }

  const graph = new StateGraph(annotation)
    .addNode(
      "input",
      node("input", (run) => {
        const processed = processTripInput(input, (args) => {
          run.counters.toolExecutions++;
          const finish = begin(record, run, "tool", {
            tool: "resolve_destination",
          });
          const result = resolveDestination(args);
          finish(result.ok ? { outcome: "available" } : result.error);
          return result;
        });
        if (processed.status === "clarification") {
          run.clarification = processed.clarification;
          return { outcome: "clarification", reason: processed.reason };
        }
        confirmed = processed;
        run.confirmedTrip = processed.confirmedTrip;
        return { outcome: "passed" };
      }),
    )
    .addNode(
      "clarification",
      node("clarification", (run) => {
        run.status = "awaiting_clarification";
        return { outcome: "clarification" };
      }),
    )
    .addNode(
      "coordinator",
      node(
        "coordinator",
        async (run) => {
          const { confirmedTrip: trip, destination } = confirmed!;
          const raw = await invoke(run, () =>
            agents.coordinator(
              {
                trip: structuredClone(trip),
                destination: structuredClone(destination),
                remainingDataCalls:
                  maxToolExecutions - run.counters.toolExecutions - 1,
              },
              signal,
            ),
          );
          const reply = coordinatorResponseSchema.safeParse(raw);
          if (!reply.success) {
            run.failure = failure(
              raw === undefined ? "unavailable_inference" : "invalid_response",
            );
            return run.failure.error;
          }
          const { decision } = reply.data;
          if (decision.kind === "clarify") {
            run.clarification = {
              ...decision.clarification,
              fields: [...new Set(decision.clarification.fields)],
              question: "Confirm the requested trip fields before planning.",
            };
            return { outcome: "clarification" };
          }
          selections = decision.operations;
          return { outcome: "available" };
        },
        "planner_v1",
      ),
    )
    .addNode(
      "tool_selection",
      node("tool_selection", (run) => {
        const { confirmedTrip, destination } = confirmed!;
        const result = validateToolPlan(
          selections,
          confirmedTrip,
          destination,
          run.counters.toolExecutions,
        );
        if (!result.ok) {
          run.failure = result;
          return result.error;
        }
        run.selectedOperations = selections;
        return { outcome: "passed" };
      }),
    )
    .addNode(
      "evidence",
      node("evidence", async (run) => {
        const { confirmedTrip: trip, destination } = confirmed!;
        for (const operation of run.selectedOperations) {
          guard();
          if (
            operation.name === "get_weather" &&
            run.evidence.places.length === 0
          )
            continue;
          if (
            operation.name === "get_fx_rate" &&
            !requiredFxBases(trip, run.evidence.places).includes(
              operation.args.base,
            )
          )
            continue;
          const cacheKey =
            operation.name === "search_places"
              ? JSON.stringify(operation.args)
              : undefined;
          const cached = cacheKey && catalogCache.get(cacheKey);
          const finish = begin(record, run, "tool", { tool: operation.name });
          if (cached) {
            run.evidence = withEvidence(run.evidence, structuredClone(cached));
            finish({ outcome: "cached" });
            continue;
          }
          run.counters.toolExecutions++;
          const completed = await executeDataOperation(
            operation,
            trip,
            destination,
            tools,
            signal,
          );
          if (signal.aborted) {
            finish({ code: stopCode() });
            guard();
          }
          run.toolResults = [...run.toolResults, completed];
          run.evidence = withEvidence(run.evidence, completed);
          if (
            cacheKey &&
            completed.name === "search_places" &&
            completed.result.ok
          ) {
            if (catalogCache.size >= 6)
              catalogCache.delete(catalogCache.keys().next().value!);
            catalogCache.set(cacheKey, structuredClone(completed));
          }
          finish(dataOutcome(completed));
        }
        return { outcome: run.evidence.places.length ? "available" : "empty" };
      }),
    )
    .addNode(
      "itinerary",
      node("itinerary", (run) => draft(run, "draft"), "itinerary_v1"),
    )
    .addNode(
      "validation",
      node("validation", (run) => {
        if (!proposal) return { code: replyFailure ?? "invalid_response" };
        const grounded = groundProposal(proposal, run.evidence);
        if (!grounded.draft) {
          run.validation = grounded.validation;
          return { code: "constraint_validation_failed" };
        }
        const mark = check(run, grounded.draft);
        if (run.candidate) run.proposal = proposal;
        return mark;
      }),
    )
    .addNode(
      "correction",
      node(
        "correction",
        (run) => {
          run.counters.repairs++;
          return draft(run, "repair");
        },
        "repair_v1",
      ),
    )
    .addNode(
      "fallback",
      node("fallback", (run) => {
        const reason =
          run.failure?.error.code ??
          replyFailure ??
          (!run.evidence.places.length
            ? "unavailable_data"
            : proposal
              ? "constraint_validation_failed"
              : "invalid_response");
        run.fallbackReason = reason;
        if (
          run.evidence.places.length &&
          run.counters.toolExecutions < maxToolExecutions
        ) {
          const { confirmedTrip: trip, destination } = confirmed!;
          const mark = check(
            run,
            buildItinerary(trip, run.evidence, destination.coordinates, true),
          );
          if (run.candidate)
            return { outcome: ready(run) ? "available" : "partial", reason };
          run.status = "partial";
          return mark;
        }
        run.status = run.failure ? "failed" : "partial";
        return { outcome: "unresolved", reason };
      }),
    )
    .addNode(
      "review",
      node("review", (run) => {
        run.status = ready(run) ? "awaiting_review" : "partial";
        return {
          outcome:
            run.status === "awaiting_review" ? "awaiting_review" : "partial",
        };
      }),
    )
    .addEdge(START, "input")
    .addConditionalEdges(
      "input",
      ({ run }) =>
        run.clarification.status === "required"
          ? "clarification"
          : "coordinator",
      ["clarification", "coordinator"],
    )
    .addEdge("clarification", END)
    .addConditionalEdges(
      "coordinator",
      ({ run }) =>
        run.clarification.status === "required"
          ? "clarification"
          : run.failure
            ? "fallback"
            : "tool_selection",
      ["clarification", "fallback", "tool_selection"],
    )
    .addConditionalEdges(
      "tool_selection",
      ({ run }) => (run.failure ? "fallback" : "evidence"),
      ["fallback", "evidence"],
    )
    .addConditionalEdges(
      "evidence",
      ({ run }) => (run.evidence.places.length ? "itinerary" : "fallback"),
      ["itinerary", "fallback"],
    )
    .addEdge("itinerary", "validation")
    .addConditionalEdges(
      "validation",
      ({ run }) => {
        if (run.candidate) return "review";
        if (
          run.counters.repairs === 0 &&
          run.counters.agentAttempts < maxAgentAttempts &&
          run.counters.toolExecutions < maxToolExecutions &&
          run.validation?.issues.some(
            ({ correctionPossible }) => correctionPossible,
          )
        )
          return "correction";
        return "fallback";
      },
      ["review", "correction", "fallback"],
    )
    .addEdge("correction", "validation")
    .addConditionalEdges(
      "fallback",
      ({ run }) => (run.candidate ? "review" : END),
      ["review", END],
    )
    .addEdge("review", END)
    .compile();

  try {
    const { run } = await graph.invoke(
      { run: initial },
      { recursionLimit: 16 },
    );
    guard();
    return { state: simulatedStateSchema.parse(run), events };
  } catch {
    const code = stopCode();
    const state = simulatedStateSchema.parse({
      ...latest,
      status: code === "cancelled" ? "cancelled" : "failed",
      failure: failure(code),
      candidate: undefined,
      proposal: undefined,
    });
    return { state, events };
  } finally {
    clearTimeout(timer);
  }
}

/** One in-memory planner per caller. A new revision supersedes the active run. */
export function createSimulatedPlanner(options: Options = {}) {
  const catalogCache = new Map<string, SearchResult>();
  let active: AbortController | undefined;
  let current: SimulatedState | undefined;
  let revision = 0;

  async function run(
    input: unknown,
    onEvent = options.onEvent,
  ): Promise<SimulatedRunResult> {
    active?.abort("cancelled");
    const controller = new AbortController();
    active = controller;
    const state = simulatedStateSchema.parse({
      runId: crypto.randomUUID(),
      revision: ++revision,
      mode: "simulated",
      status: "running",
      stage: "input",
      approval: { status: "pending" },
      clarification: { status: "none" },
      selectedOperations: [],
      toolResults: [],
      evidence: { places: [], weather: null, fx: [] },
      counters: { steps: 0, agentAttempts: 0, toolExecutions: 0, repairs: 0 },
    });
    current = state;
    const result = await execute(
      input,
      state,
      controller,
      { ...options, onEvent },
      catalogCache,
      (next) => {
        if (active === controller) current = next;
      },
    );
    if (active === controller) {
      current = result.state;
      active = undefined;
    }
    return structuredClone(result);
  }

  function matches(key: RevisionKey) {
    return current?.runId === key.runId && current.revision === key.revision;
  }

  return {
    run,
    current: () => structuredClone(current),
    cancel: () => active?.abort("cancelled"),
    resume(key: RevisionKey, input: unknown, onEvent?: (event: Event) => void) {
      if (
        !active &&
        matches(key) &&
        current?.status === "awaiting_clarification"
      )
        return run(input, onEvent);
    },
    approve(key: RevisionKey) {
      if (active || !matches(key) || current?.status !== "awaiting_review")
        return undefined;
      const events: Event[] = [];
      const approved = {
        ...current,
        counters: { ...current.counters },
        status: "successful" as const,
        approval: {
          status: "approved" as const,
          revision: current.revision,
          at: new Date().toISOString(),
        },
      };
      const finish = begin((event) => events.push(event), approved, "review");
      finish({ outcome: "approved" });
      current = simulatedStateSchema.parse(approved);
      return structuredClone({ state: current, events });
    },
  };
}
