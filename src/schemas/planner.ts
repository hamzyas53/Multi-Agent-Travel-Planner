import { z } from "zod";
import { failure } from "./errors";
import { itineraryProposalSchema } from "./itinerary";
import { currencyPairSchema } from "./evidence";
import { dataOperationSchema, maxToolExecutions } from "./tools";
import { calendarDateSchema, maxTripDays } from "./trip";

export const maxAgentAttempts = 3;
export const promptVersionSchema = z.enum([
  "planner_v1",
  "itinerary_v1",
  "repair_v1",
  "planner_v4",
  "itinerary_v4",
  "repair_v4",
]);

export const clarificationRequestSchema = z.strictObject({
  status: z.literal("required"),
  fields: z
    .array(z.enum(["cityId", "dates", "partySize", "preferences", "budget"]))
    .min(1)
    .max(5),
  question: z.string().trim().min(1).max(300),
});

export const plannerDecisionSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("clarify"),
    clarification: clarificationRequestSchema,
  }),
  z.strictObject({
    kind: z.literal("select_tools"),
    operations: z.array(dataOperationSchema).min(1).max(maxToolExecutions),
  }),
]);

export const coordinatorResponseSchema = z.strictObject({
  role: z.literal("coordinator"),
  decision: plannerDecisionSchema,
});

export const agentResponseSchema = z.discriminatedUnion("role", [
  coordinatorResponseSchema,
  z.strictObject({
    role: z.enum(["itinerary", "repair"]),
    proposal: itineraryProposalSchema,
  }),
]);

export const groundedProposalSchema = itineraryProposalSchema
  .omit({ explanation: true })
  .extend({
    tradeOff: z.enum(["pace_windows", "indoor_for_rain", "budget_priority"]),
    weatherDates: z.array(calendarDateSchema).max(maxTripDays),
    fxPairs: z.array(currencyPairSchema).max(maxToolExecutions),
    uncertainties: z
      .array(
        z.enum([
          "unverified_hours",
          "missing_forecast",
          "missing_cost",
          "missing_fx",
        ]),
      )
      .max(4),
  });

const itineraryResponseFields = {
  role: z.literal("itinerary"),
  proposal: groundedProposalSchema,
};
export const itineraryResponseSchema = z.strictObject({
  ...itineraryResponseFields,
  operation: z.literal("draft"),
});
export const repairResponseSchema = z.strictObject({
  ...itineraryResponseFields,
  operation: z.literal("repair"),
});

export function parseAgentResponse(input: unknown) {
  const parsed = agentResponseSchema.safeParse(input);
  return parsed.success
    ? { ok: true as const, data: parsed.data }
    : failure("invalid_response");
}
