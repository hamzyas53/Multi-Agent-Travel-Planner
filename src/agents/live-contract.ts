import { z } from "zod";
import { currencyPairSchema, recordIdSchema } from "../schemas/evidence";
import { validationIssueSchema } from "../schemas/itinerary";
import { groundedProposalSchema } from "../schemas/planner";
import { maxPlaceResults, maxToolExecutions } from "../schemas/tools";
import {
  calendarDateSchema,
  confirmedTripSchema,
  maxTripDays,
} from "../schemas/trip";

export const maxStepBytes = 16_384;

/** What the browser may send. Every field is an ID, enum, date or number, so no free text reaches the model. */
export const agentStepSchema = z.discriminatedUnion("role", [
  z.strictObject({
    role: z.literal("coordinator"),
    trip: confirmedTripSchema,
    remainingDataCalls: z.int().min(1).max(maxToolExecutions),
  }),
  z.strictObject({
    role: z.literal("itinerary"),
    operation: z.enum(["draft", "repair"]),
    trip: confirmedTripSchema,
    placeIds: z.array(recordIdSchema).min(1).max(maxPlaceResults),
    forecast: z
      .array(
        z.strictObject({
          date: calendarDateSchema,
          lowCelsius: z.number(),
          highCelsius: z.number(),
          precipitationProbabilityPercent: z.int().min(0).max(100),
        }),
      )
      .max(maxTripDays),
    fxPairs: z.array(currencyPairSchema).max(maxToolExecutions),
    issues: z
      .array(
        validationIssueSchema.pick({ code: true, date: true, placeId: true }),
      )
      .max(40),
    proposal: groundedProposalSchema.optional(),
  }),
]);
export type AgentStep = z.infer<typeof agentStepSchema>;

export const agentStepResultSchema = z.strictObject({
  reply: z.unknown(),
  model: z.string().min(1).max(100),
  usage: z.strictObject({
    inputTokens: z.int().nonnegative().nullable(),
    outputTokens: z.int().nonnegative().nullable(),
  }),
});
