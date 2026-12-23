import { z } from "zod";
import { errorCodeSchema, failureSchema } from "./errors";
import {
  approvalSchema,
  budgetResultSchema,
  itineraryDraftSchema,
  revisionNumberSchema,
  validationResultSchema,
} from "./itinerary";
import {
  clarificationRequestSchema,
  groundedProposalSchema,
  maxAgentAttempts,
  promptVersionSchema,
} from "./planner";
import {
  completedToolSchema,
  dataOperationSchema,
  evidenceSchema,
  maxToolExecutions,
  toolNameSchema,
} from "./tools";
import {
  confirmedTripSchema,
  timestampSchema,
  tripRequestSchema,
} from "./trip";

export const executionDeadlineMs = 60_000;
export const maxHistoryRuns = 20;

const runIdSchema = z.uuid();
const executionModeSchema = z.enum(["simulated", "guest", "replay", "live"]);
const countersSchema = z.strictObject({
  steps: z.int().nonnegative(),
  agentAttempts: z.int().min(0).max(maxAgentAttempts),
  toolExecutions: z.int().min(0).max(maxToolExecutions),
  repairs: z.int().min(0).max(1),
});

const workflowStateSchema = z
  .strictObject({
    runId: runIdSchema,
    mode: executionModeSchema,
    confirmedTrip: confirmedTripSchema.optional(),
    clarification: z.discriminatedUnion("status", [
      z.strictObject({ status: z.literal("none") }),
      clarificationRequestSchema,
    ]),
    selectedOperations: z.array(dataOperationSchema).max(maxToolExecutions),
    toolResults: z.array(completedToolSchema).max(maxToolExecutions),
    evidence: evidenceSchema,
    candidate: itineraryDraftSchema.optional(),
    budget: budgetResultSchema.optional(),
    validation: validationResultSchema.optional(),
    revision: revisionNumberSchema,
    approval: approvalSchema,
    counters: countersSchema,
    failure: failureSchema.optional(),
  })
  .refine(
    ({ candidate, confirmedTrip }) =>
      !candidate || candidate.cityId === confirmedTrip?.cityId,
    {
      path: ["candidate", "cityId"],
      message: "A candidate must use the confirmed city.",
    },
  )
  .refine(
    ({ approval, candidate, revision, validation, clarification, failure }) =>
      approval.status === "pending" ||
      (approval.revision === revision &&
        candidate &&
        validation?.status === "passed" &&
        clarification.status === "none" &&
        !failure),
    {
      path: ["approval"],
      message: "Approval requires the current draft to pass validation.",
    },
  );

export const tripStateSchema = workflowStateSchema.safeExtend({
  originalInput: tripRequestSchema,
});
export type TripState = z.infer<typeof tripStateSchema>;

export const runStageSchema = z.enum([
  "input",
  "clarification",
  "coordinator",
  "tool_selection",
  "tool",
  "evidence",
  "itinerary",
  "budget",
  "validation",
  "correction",
  "fallback",
  "review",
  "storage",
]);
export const agentRunStateSchema = workflowStateSchema
  .safeExtend({
    mode: z.enum(["simulated", "live"]),
    status: z.enum([
      "running",
      "awaiting_clarification",
      "awaiting_review",
      "successful",
      "partial",
      "failed",
      "cancelled",
    ]),
    stage: runStageSchema,
    fallbackReason: errorCodeSchema.optional(),
    proposal: groundedProposalSchema.optional(),
  })
  .refine(({ status, candidate, validation, approval }) => {
    if (status === "successful") return approval.status === "approved";
    if (approval.status !== "pending") return false;
    return (
      status !== "awaiting_review" ||
      (candidate && validation?.status === "passed")
    );
  }, "The run status must agree with its review and validation state.");
export type AgentRunState = z.infer<typeof agentRunStateSchema>;

const eventFields = {
  runId: runIdSchema,
  at: timestampSchema,
  mode: executionModeSchema,
  step: runStageSchema,
  tool: toolNameSchema.optional(),
  revision: revisionNumberSchema.optional(),
  promptVersion: promptVersionSchema.optional(),
};

export const runEventSchema = z.discriminatedUnion("status", [
  z.strictObject({ ...eventFields, status: z.literal("started") }),
  z.strictObject({
    ...eventFields,
    status: z.literal("succeeded"),
    durationMs: z.int().nonnegative(),
    reason: errorCodeSchema.optional(),
    outcome: z
      .enum([
        "available",
        "incomplete",
        "empty",
        "passed",
        "applied",
        "unresolved",
        "partial",
        "clarification",
        "cached",
        "awaiting_review",
        "approved",
      ])
      .optional(),
  }),
  z.strictObject({
    ...eventFields,
    status: z.literal("failed"),
    durationMs: z.int().nonnegative(),
    errorCode: errorCodeSchema,
  }),
]);
export type RunEvent = z.infer<typeof runEventSchema>;

export const monitoringRecordSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    runId: runIdSchema,
    mode: executionModeSchema,
    revision: revisionNumberSchema,
    startedAt: timestampSchema,
    durationMs: z.int().nonnegative(),
    counters: countersSchema,
    outcome: z.discriminatedUnion("status", [
      z.strictObject({ status: z.literal("succeeded") }),
      z.strictObject({
        status: z.enum(["partial", "failed", "cancelled"]),
        reason: errorCodeSchema,
      }),
    ]),
    usage: z
      .strictObject({
        modelId: z.string().min(1).max(100),
        promptVersion: z.string().min(1).max(40),
        inputTokens: z.int().nonnegative().nullable(),
        outputTokens: z.int().nonnegative().nullable(),
      })
      .nullable(),
    events: z.array(runEventSchema).max(96).optional(),
  })
  .refine(
    ({ events, runId, mode, revision }) =>
      !events ||
      events.every(
        (event) =>
          event.runId === runId &&
          event.mode === mode &&
          (event.revision === undefined || event.revision === revision),
      ),
    { path: ["events"], message: "Events must belong to this run revision." },
  );
export type MonitoringRecord = z.infer<typeof monitoringRecordSchema>;
