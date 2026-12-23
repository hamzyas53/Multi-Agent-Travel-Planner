import { z } from "zod";
import {
  calendarDateSchema,
  cityIdSchema,
  currencySchema,
  inclusiveDays,
  interestSchema,
  maxTripDays,
  moneyRangeSchema,
  moneySchema,
  timestampSchema,
  tripDatesSchema,
} from "./trip";

export const recordIdSchema = z
  .string()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/);
export const coordinatesSchema = z.strictObject({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

export const coordinateBoundsSchema = z
  .strictObject({
    southwest: coordinatesSchema,
    northeast: coordinatesSchema,
  })
  .refine(
    ({ southwest, northeast }) =>
      southwest.latitude < northeast.latitude &&
      southwest.longitude < northeast.longitude,
  );

const sourceIdentity = {
  id: recordIdSchema,
  name: z.string().trim().min(1).max(120),
  retrievedAt: timestampSchema,
};

const referenceUrlSchema = z
  .url({ protocol: /^https$/ })
  .max(2048)
  .refine((value) => {
    const url = URL.parse(value);
    return url !== null && !url.username && !url.password;
  }, "Source URLs must omit user information.");

export const referenceSourceSchema = z.strictObject({
  ...sourceIdentity,
  kind: z.literal("reference"),
  url: referenceUrlSchema,
  revision: z.int().positive().optional(),
});

export const sourceSchema = z.discriminatedUnion("kind", [
  z.strictObject({ ...sourceIdentity, kind: z.literal("fixture") }),
  referenceSourceSchema,
  z.strictObject({ ...sourceIdentity, kind: z.literal("derived") }),
]);

export const unknownCostSchema = z.strictObject({
  status: z.literal("unknown"),
  reason: z.enum(["missing_price", "unavailable_price", "missing_fx"]),
});

export const costSchema = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("known"),
    amount: moneySchema,
    basis: z.enum(["sourced", "user_estimate", "fixture"]),
    per: z.enum(["person", "party"]),
  }),
  moneyRangeSchema.safeExtend({
    status: z.literal("estimate"),
    per: z.enum(["person", "party"]),
  }),
  unknownCostSchema,
]);

export const attractionSchema = z.strictObject({
  id: recordIdSchema,
  cityId: cityIdSchema,
  name: z.string().trim().min(1).max(120),
  category: interestSchema,
  interests: z
    .array(interestSchema)
    .min(1)
    .max(interestSchema.options.length)
    .optional(),
  setting: z.enum(["indoor", "outdoor", "mixed", "unknown"]),
  coordinates: coordinatesSchema,
  admission: costSchema,
  admissionSource: referenceSourceSchema.optional(),
  admissionScope: z.string().trim().min(1).max(120).optional(),
  venueSource: referenceSourceSchema.optional(),
  visitDuration: z
    .strictObject({
      status: z.literal("estimated"),
      minutes: z.int().min(1).max(480),
    })
    .optional(),
  source: sourceSchema,
});

export const publicDataFailureSchema = z.enum([
  "unavailable_data",
  "timeout",
  "rate_limited",
  "invalid_response",
]);

const unavailableReasonSchema = z.enum([
  "no_data",
  "source_unavailable",
  "outside_coverage",
]);
export const forecastHorizonDays = 16;
export function isForecastDate(today: string, date: string) {
  const offset = inclusiveDays(today, date);
  return offset >= 1 && offset <= forecastHorizonDays;
}
const availableWeatherDaySchema = z
  .strictObject({
    date: calendarDateSchema,
    status: z.enum(["available", "stale"]),
    lowCelsius: z.number(),
    highCelsius: z.number(),
    precipitationProbabilityPercent: z.int().min(0).max(100),
    forecastAsOf: timestampSchema,
    source: sourceSchema,
  })
  .refine(({ lowCelsius, highCelsius }) => lowCelsius <= highCelsius, {
    path: ["highCelsius"],
    message: "High temperature must be at least the low temperature.",
  });

export const weatherEvidenceSchema = z
  .strictObject({
    cityId: cityIdSchema,
    requestedDates: tripDatesSchema,
    providerFailure: publicDataFailureSchema.optional(),
    days: z
      .array(
        z.discriminatedUnion("status", [
          availableWeatherDaySchema,
          z.strictObject({
            date: calendarDateSchema,
            status: z.literal("unavailable"),
            reason: unavailableReasonSchema,
          }),
        ]),
      )
      .min(1)
      .max(maxTripDays),
  })
  .refine(
    ({ requestedDates: { startDate, endDate }, days }) =>
      days.length === inclusiveDays(startDate, endDate) &&
      days[0]?.date === startDate &&
      days.every(
        ({ date }, index) => inclusiveDays(startDate, date) === index + 1,
      ),
    {
      path: ["days"],
      message: "Include one ordered coverage record for each requested date.",
    },
  );

export const currencyPairSchema = z.strictObject({
  base: currencySchema,
  quote: currencySchema,
});

export const maxFreshFxAgeDays = 4;

export const positiveDecimalSchema = z
  .string()
  .regex(/^(?:0|[1-9][0-9]{0,11})(?:\.[0-9]{1,12})?$/)
  .refine((value) => /[1-9]/.test(value), "Rate must be positive.");

export const fxEvidenceSchema = z.discriminatedUnion("status", [
  currencyPairSchema
    .extend({
      status: z.enum(["available", "stale"]),
      rate: positiveDecimalSchema,
      asOf: calendarDateSchema,
      source: sourceSchema,
    })
    .refine(
      ({ base, quote, rate }) => base !== quote || /^1(?:\.0+)?$/.test(rate),
      {
        path: ["rate"],
        message: "Same-currency rates must equal 1.",
      },
    ),
  currencyPairSchema.extend({
    status: z.literal("unavailable"),
    reason: unavailableReasonSchema,
  }),
]);
