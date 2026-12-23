import { z } from "zod";

export const cityIdSchema = z.enum([
  "istanbul",
  "budapest",
  "naples",
  "athens",
  "zurich",
  "paris",
]);
export const currencySchema = z.enum([
  "INR",
  "USD",
  "EUR",
  "GBP",
  "CHF",
  "TRY",
  "HUF",
]);
export const calendarDateSchema = z.iso.date();
export const maxTripDays = 7;
export const dayCountSchema = z.int().min(1).max(maxTripDays);
export const partySizeSchema = z.int().min(1).max(6);
export const timestampSchema = z.iso.datetime();

const dayMilliseconds = 86_400_000;

export function inclusiveDays(startDate: string, endDate: string): number {
  return (Date.parse(endDate) - Date.parse(startDate)) / dayMilliseconds + 1;
}

export function addCalendarDays(date: string, days: number): string {
  return new Date(Date.parse(date) + days * dayMilliseconds)
    .toISOString()
    .split("T")[0]!;
}

export function tripDays({
  startDate,
  endDate,
}: {
  startDate: string;
  endDate: string;
}): string[] {
  return Array.from({ length: inclusiveDays(startDate, endDate) }, (_, index) =>
    addCalendarDays(startDate, index),
  );
}

export const tripDatesSchema = z
  .strictObject({ startDate: calendarDateSchema, endDate: calendarDateSchema })
  .refine(
    ({ startDate, endDate }) =>
      dayCountSchema.safeParse(inclusiveDays(startDate, endDate)).success,
    {
      path: ["endDate"],
      message:
        "End date must be on or after start date and the trip must span 1–7 days.",
    },
  );

export const interestSchema = z.enum([
  "sightseeing",
  "museum",
  "park",
  "culture",
  "food",
]);
const interestsSchema = z
  .array(interestSchema)
  .max(interestSchema.options.length);
const preferencesSchema = z.strictObject({
  interests: interestsSchema,
  pace: z.enum(["relaxed", "balanced", "busy"]),
  preferIndoorsInRain: z.boolean(),
  setting: z.enum(["indoor", "outdoor"]).optional(),
});

export const minorUnitsSchema = z.int().nonnegative();
export const moneySchema = z.strictObject({
  currency: currencySchema,
  minorUnits: minorUnitsSchema,
});
export const moneyRangeSchema = z
  .strictObject({
    currency: currencySchema,
    lowMinorUnits: minorUnitsSchema,
    highMinorUnits: minorUnitsSchema,
  })
  .refine(
    ({ lowMinorUnits, highMinorUnits }) => lowMinorUnits <= highMinorUnits,
    {
      message: "The high estimate must be at least the low estimate.",
      path: ["highMinorUnits"],
    },
  );
export const budgetCategorySchema = z.enum([
  "activities",
  "food",
  "local_transport",
  "lodging",
  "flights",
]);

const dailyEstimateSchema = moneyRangeSchema.safeExtend({
  per: z.enum(["person", "party"]),
});

export const tripBudgetSchema = z.strictObject({
  limit: moneySchema,
  includedCategories: z
    .array(budgetCategorySchema)
    .min(1)
    .max(budgetCategorySchema.options.length)
    .refine(
      (categories) => new Set(categories).size === categories.length,
      "Budget categories must be unique.",
    ),
  lodgingEstimate: moneySchema.optional(),
  flightEstimate: moneySchema.optional(),
  dailyFoodEstimate: dailyEstimateSchema.optional(),
  dailyLocalTransportEstimate: dailyEstimateSchema.optional(),
});

export const confirmedTripSchema = z.strictObject({
  cityId: cityIdSchema,
  dates: tripDatesSchema,
  partySize: partySizeSchema,
  preferences: preferencesSchema,
  budget: tripBudgetSchema,
});

const dateSelectionSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("dates"), dates: tripDatesSchema }),
  z.strictObject({
    kind: z.literal("duration"),
    days: dayCountSchema,
    startDate: calendarDateSchema.optional(),
  }),
]);

export const tripRequestSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("text"),
    text: z.string().trim().min(1).max(2000),
  }),
  z.strictObject({
    kind: z.literal("structured"),
    constraints: confirmedTripSchema
      .omit({ dates: true })
      .extend({ schedule: dateSelectionSchema }),
  }),
]);

export type TripRequest = z.infer<typeof tripRequestSchema>;
