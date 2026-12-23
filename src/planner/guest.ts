import type { z } from "zod";
import { type errorCodeSchema } from "../schemas/errors";
import {
  executionDeadlineMs,
  monitoringRecordSchema,
  runEventSchema,
  tripStateSchema,
  type TripState,
} from "../schemas/run";
import { maxToolExecutions } from "../schemas/tools";
import { resolveDestination } from "../tools/catalog";
import { collectEvidence, dataOutcome, type PlannerTools } from "./coordinator";
import { canCorrect, correctItinerary } from "./correction";
import { processTripInput } from "./input";
import { buildItinerary } from "./itinerary";
import { validateItinerary } from "./validate";
import { calculateBudget } from "../tools/budget";

type Event = z.infer<typeof runEventSchema>;
type Outcome = Extract<Event, { status: "succeeded" }>["outcome"];
type ToolResult = TripState["toolResults"][number];
type ErrorCode = z.infer<typeof errorCodeSchema>;

/** Runs the account-free planner. Only events and the summary are safe to export as telemetry. */
export async function planGuest(
  input: unknown,
  tools?: PlannerTools,
  {
    signal: cancellation,
    onEvent,
  }: { signal?: AbortSignal; onEvent?: (event: Event) => void } = {},
) {
  const deadline = AbortSignal.timeout(executionDeadlineMs);
  const signal = cancellation
    ? AbortSignal.any([cancellation, deadline])
    : deadline;
  signal.throwIfAborted();
  const runId = crypto.randomUUID();
  const startedAt = new Date().toISOString();
  const started = performance.now();
  const mode = "guest" as const;
  const events: Event[] = [];
  const selectedOperations: TripState["selectedOperations"] = [];
  const toolResults: TripState["toolResults"] = [];
  const counters = {
    steps: 0,
    agentAttempts: 0,
    toolExecutions: 0,
    repairs: 0,
  };
  const elapsed = (time: number) =>
    Math.max(0, Math.round(performance.now() - time));
  function record(event: Event) {
    events.push(event);
    onEvent?.(event);
  }

  function begin(step: Event["step"], tool?: Event["tool"]) {
    const time = performance.now();
    const fields = { runId, mode, step, ...(tool && { tool }) };
    counters.steps++;
    record(
      runEventSchema.parse({
        ...fields,
        at: new Date().toISOString(),
        status: "started",
      }),
    );
    return (outcome?: Outcome, errorCode?: ErrorCode) => {
      const finished = {
        ...fields,
        at: new Date().toISOString(),
        durationMs: elapsed(time),
      };
      record(
        runEventSchema.parse(
          errorCode
            ? { ...finished, status: "failed", errorCode }
            : { ...finished, status: "succeeded", ...(outcome && { outcome }) },
        ),
      );
    };
  }
  function finishTool(finish: ReturnType<typeof begin>, completed: ToolResult) {
    toolResults.push(completed);
    counters.toolExecutions++;
    if (
      completed.name === "search_places" ||
      completed.name === "get_weather" ||
      completed.name === "get_fx_rate"
    ) {
      const result = dataOutcome(completed);
      if ("code" in result) finish(undefined, result.code);
      else finish(result.outcome);
    } else {
      finish(
        completed.result.ok ? "available" : undefined,
        completed.result.ok ? undefined : completed.result.error.code,
      );
    }
  }
  function trace(
    status: "succeeded" | "partial" | "failed",
    reason: ErrorCode = "unavailable_data",
  ) {
    signal.throwIfAborted();
    if (performance.now() - started >= executionDeadlineMs)
      throw new DOMException("Planning timed out.", "TimeoutError");
    const summary = monitoringRecordSchema.parse({
      schemaVersion: 1,
      runId,
      mode,
      revision: 1,
      startedAt,
      durationMs: elapsed(started),
      counters,
      outcome: status === "succeeded" ? { status } : { status, reason },
      usage: null,
      events,
    });
    return { events, summary };
  }

  const finishInput = begin("input");
  const processed = processTripInput(input, (args) => {
    const finish = begin("tool", "resolve_destination");
    const result = resolveDestination(args);
    finishTool(finish, { name: "resolve_destination", args, result });
    return result;
  });
  if (processed.status === "clarification") {
    finishInput("clarification");
    return { ...processed, ...trace("partial", processed.reason) };
  }
  finishInput("passed");
  const { confirmedTrip, destination, request } = processed;
  const finishCoordination = begin("coordinator");
  const evidence = await collectEvidence(
    confirmedTrip,
    destination,
    tools,
    (operation) => {
      selectedOperations.push(operation);
      const finish = begin("tool", operation.name);
      return (completed) => finishTool(finish, completed);
    },
    signal,
  );
  finishCoordination(evidence.places.length ? "available" : "empty");

  const finishDraft = begin("itinerary");
  let candidate = buildItinerary(
    confirmedTrip,
    evidence,
    destination.coordinates,
  );
  finishDraft(
    candidate.days.some(({ slots }) => slots.length) ? "available" : "empty",
  );

  const check: typeof validateItinerary = (draft, constraints, sources) => {
    const finish = begin("validation");
    const checked = validateItinerary(
      draft,
      constraints,
      sources,
      undefined,
      (input) => {
        counters.toolExecutions++;
        const finishBudget = begin("budget", "calculate_budget");
        const result = calculateBudget(input);
        if (result.ok)
          finishBudget(
            result.data.status === "incomplete" ? "incomplete" : "available",
          );
        else finishBudget(undefined, result.error.code);
        return result;
      },
    );
    if (checked.validation.status === "failed")
      finish(undefined, "constraint_validation_failed");
    else finish("passed");
    return checked;
  };
  let checked = check(candidate, confirmedTrip, evidence);
  if (counters.toolExecutions < maxToolExecutions && canCorrect(checked)) {
    counters.repairs++;
    const finishCorrection = begin("correction");
    const correction = correctItinerary(
      checked,
      confirmedTrip,
      evidence,
      check,
    );
    if (correction.status === "applied") {
      candidate = correction.draft;
      checked = correction.checked;
      finishCorrection("applied");
    } else {
      finishCorrection("unresolved");
    }
  }
  const { validation, budget } = checked;
  const hasActivities = candidate.days.some(({ slots }) => slots.length);
  const status =
    validation.status === "passed" &&
    budget?.status === "within_budget" &&
    !validation.issues.some(({ code }) => code === "incomplete_schedule")
      ? "validated"
      : "partial";
  if (
    status === "partial" ||
    validation.issues.some(({ code }) => code === "missing_forecast")
  ) {
    const finishFallback = begin("fallback");
    finishFallback(
      status === "validated"
        ? "available"
        : hasActivities
          ? "partial"
          : "empty",
    );
  }
  const state = tripStateSchema.parse({
    runId,
    mode,
    originalInput: request,
    confirmedTrip,
    clarification: { status: "none" },
    selectedOperations,
    toolResults,
    evidence,
    candidate,
    budget,
    validation,
    revision: 1,
    approval: { status: "pending" },
    counters,
  });
  return {
    status,
    state,
    destination,
    ...trace(
      status === "validated" ? "succeeded" : "partial",
      validation.status === "failed" ||
        budget?.status === "over_budget" ||
        budget?.status === "uncertain"
        ? "constraint_validation_failed"
        : "unavailable_data",
    ),
  } as const;
}
