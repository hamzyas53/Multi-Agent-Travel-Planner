import { z } from "zod";
import { costSchema, recordIdSchema } from "./evidence";
import {
  budgetCategorySchema,
  calendarDateSchema,
  cityIdSchema,
  confirmedTripSchema,
  maxTripDays,
  moneyRangeSchema,
  moneySchema,
  timestampSchema,
} from "./trip";

export const revisionNumberSchema = z.int().positive();
export const tripIdSchema = z.uuid();
const slotProposalSchema = z
  .strictObject({
    placeId: recordIdSchema,
    startTime: z.iso.time({ precision: -1 }),
    endTime: z.iso.time({ precision: -1 }),
    alternativePlaceId: recordIdSchema.optional(),
  })
  .refine(({ startTime, endTime }) => startTime < endTime, {
    path: ["endTime"],
    message: "An activity must end after it starts on the same day.",
  });

const dayProposalSchema = z.strictObject({
  date: calendarDateSchema,
  slots: z.array(slotProposalSchema).max(12),
});

export const itineraryProposalSchema = z.strictObject({
  cityId: cityIdSchema,
  days: z.array(dayProposalSchema).min(1).max(maxTripDays),
  explanation: z.string().trim().min(1).max(600),
});

const activitySlotSchema = slotProposalSchema.safeExtend({
  cost: costSchema,
  notes: z.string().max(300).optional(),
});

export const itineraryDraftSchema = itineraryProposalSchema.extend({
  days: z
    .array(
      dayProposalSchema.extend({ slots: z.array(activitySlotSchema).max(12) }),
    )
    .min(1)
    .max(maxTripDays),
});

const issueCodeSchema = z.enum([
  "invalid_schema",
  "destination_mismatch",
  "unsupported_place",
  "invalid_evidence",
  "missing_evidence",
  "outside_trip_dates",
  "invalid_time_slot",
  "overlapping_slots",
  "duplicate_activity",
  "invalid_visit_duration",
  "cost_mismatch",
  "budget_mismatch",
  "budget_exceeded",
  "budget_uncertain",
  "missing_cost",
  "missing_fx",
  "missing_forecast",
  "incomplete_schedule",
  "unverified_hours",
]);

export const validationIssueSchema = z.strictObject({
  code: issueCodeSchema,
  severity: z.enum(["error", "warning"]),
  date: calendarDateSchema.optional(),
  placeId: recordIdSchema.optional(),
  field: z.string().min(1).max(160).optional(),
  explanation: z.string().min(1).max(300).optional(),
  correctionPossible: z.boolean().optional(),
});

export const validationResultSchema = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("passed"),
    issues: z.array(
      validationIssueSchema.extend({ severity: z.literal("warning") }),
    ),
  }),
  z.strictObject({
    status: z.literal("failed"),
    issues: z
      .array(validationIssueSchema)
      .min(1)
      .refine(
        (issues) => issues.some(({ severity }) => severity === "error"),
        "A failed validation needs an error.",
      ),
  }),
]);

const budgetBreakdownSchema = z
  .array(
    z.strictObject({
      category: budgetCategorySchema,
      estimate: moneyRangeSchema,
    }),
  )
  .max(budgetCategorySchema.options.length);

export const budgetResultSchema = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.enum(["within_budget", "over_budget", "uncertain"]),
    estimatedTotal: moneyRangeSchema,
    breakdown: budgetBreakdownSchema,
    remaining: moneyRangeSchema.optional(),
    overage: moneyRangeSchema.optional(),
  }),
  z.strictObject({
    status: z.literal("incomplete"),
    knownSubtotal: moneySchema,
    knownSubtotalRange: moneyRangeSchema.optional(),
    breakdown: budgetBreakdownSchema.optional(),
    missingCosts: z
      .array(
        z.strictObject({
          category: budgetCategorySchema,
          entryIndex: z.int().nonnegative().optional(),
          reason: z.enum([
            "missing_cost",
            "missing_price",
            "unavailable_price",
            "missing_fx",
          ]),
          originalCost: costSchema.optional(),
        }),
      )
      .min(1)
      .max(254)
      .optional(),
    missingCategories: z
      .array(budgetCategorySchema)
      .min(1)
      .max(budgetCategorySchema.options.length),
  }),
]);

const approvedSchema = z.strictObject({
  status: z.literal("approved"),
  revision: revisionNumberSchema,
  at: timestampSchema,
});

export const approvalSchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("pending") }),
  approvedSchema,
]);

const revisionFields = {
  tripId: tripIdSchema,
  revision: revisionNumberSchema,
  createdAt: timestampSchema,
  constraints: confirmedTripSchema,
  draft: itineraryDraftSchema,
};

export const itineraryRevisionSchema = z
  .strictObject({ ...revisionFields, approval: approvalSchema })
  .refine(({ constraints, draft }) => constraints.cityId === draft.cityId, {
    path: ["draft", "cityId"],
    message: "The draft must use the confirmed city.",
  })
  .refine(
    ({ revision, approval }) =>
      approval.status === "pending" || approval.revision === revision,
    {
      path: ["approval", "revision"],
      message: "Approval must refer to this revision.",
    },
  );

export const savedItinerarySchema = z.strictObject({
  schemaVersion: z.literal(1),
  itinerary: itineraryRevisionSchema.safeExtend({
    approval: approvedSchema,
    validation: validationResultSchema.options[0],
  }),
});
