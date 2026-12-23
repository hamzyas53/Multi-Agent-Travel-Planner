import { z } from "zod";
import { failureSchema } from "./errors";
import {
  attractionSchema,
  coordinateBoundsSchema,
  coordinatesSchema,
  costSchema,
  currencyPairSchema,
  fxEvidenceSchema,
  weatherEvidenceSchema,
} from "./evidence";
import {
  budgetResultSchema,
  itineraryDraftSchema,
  savedItinerarySchema,
  tripIdSchema,
  validationResultSchema,
} from "./itinerary";
import {
  cityIdSchema,
  confirmedTripSchema,
  currencySchema,
  interestSchema,
  maxTripDays,
  tripDatesSchema,
} from "./trip";

export const resolveDestination = z.strictObject({
  name: z.literal("resolve_destination"),
  args: z.strictObject({ query: z.string().trim().min(1).max(80) }),
});
export const maxPlaceResults = 30;
export const maxToolExecutions = 6;
export const searchPlaces = z.strictObject({
  name: z.literal("search_places"),
  args: z.strictObject({
    cityId: cityIdSchema,
    categories: z.array(interestSchema).max(interestSchema.options.length),
    preferredCategories: z
      .array(interestSchema)
      .max(interestSchema.options.length)
      .optional(),
    interests: z
      .array(interestSchema)
      .max(interestSchema.options.length)
      .optional(),
    setting: attractionSchema.shape.setting.optional(),
    priceStatus: z
      .enum(["known", "estimate", "unknown", "available"])
      .optional(),
    bounds: coordinateBoundsSchema.optional(),
    limit: z.int().min(1).max(maxPlaceResults),
  }),
});
export const getWeather = z.strictObject({
  name: z.literal("get_weather"),
  args: z.strictObject({
    cityId: cityIdSchema,
    dates: tripDatesSchema,
    coordinates: coordinatesSchema.optional(),
  }),
});
export const getFxRate = z.strictObject({
  name: z.literal("get_fx_rate"),
  args: currencyPairSchema,
});
export const calculateBudget = z.strictObject({
  name: z.literal("calculate_budget"),
  args: z
    .strictObject({
      draft: itineraryDraftSchema,
      constraints: confirmedTripSchema,
      rates: z.array(fxEvidenceSchema).max(42),
      foodCosts: z.array(costSchema).max(84).optional(),
      localTransportCosts: z.array(costSchema).max(84).optional(),
      unplannedActivities: z.int().min(0).max(21).optional(),
    })
    .refine(
      ({ draft, unplannedActivities = 0 }) =>
        draft.days.reduce(
          (total, { slots }) => total + slots.length,
          unplannedActivities,
        ) <=
        maxTripDays * 12,
      {
        path: ["unplannedActivities"],
        message: "The combined activity count exceeds the draft limit.",
      },
    ),
});
const validatePlan = z.strictObject({
  name: z.literal("validate_plan"),
  args: z.strictObject({
    draft: itineraryDraftSchema,
    constraints: confirmedTripSchema,
    places: z.array(attractionSchema).max(30),
    budget: budgetResultSchema,
  }),
});
const saveItinerary = z.strictObject({
  name: z.literal("save_itinerary"),
  args: savedItinerarySchema,
});

export const dataOperationSchema = z.discriminatedUnion("name", [
  searchPlaces,
  getWeather,
  getFxRate,
]);
export const toolOperationSchema = z.discriminatedUnion("name", [
  resolveDestination,
  ...dataOperationSchema.options,
  calculateBudget,
  validatePlan,
  saveItinerary,
]);

export const toolNameSchema = z.enum(
  toolOperationSchema.options.map((operation) => operation.shape.name.value),
);

export const destinationSchema = z.strictObject({
  cityId: cityIdSchema,
  timeZone: z.string().regex(/^[A-Za-z_+-]+(?:\/[A-Za-z_+-]+)+$/),
  coordinates: coordinatesSchema,
  localCurrency: currencySchema,
});

function toolResult<T extends z.ZodType>(data: T) {
  return z.strictObject({ ok: z.literal(true), data }).or(failureSchema);
}

export const resolveDestinationResult = toolResult(destinationSchema);
export const searchPlacesResult = toolResult(
  z.array(attractionSchema).max(maxPlaceResults),
);
export const getWeatherResult = toolResult(weatherEvidenceSchema);
export const getFxRateResult = toolResult(fxEvidenceSchema);
export const calculateBudgetResult = toolResult(budgetResultSchema);

export const completedToolSchema = z.discriminatedUnion("name", [
  resolveDestination.extend({ result: resolveDestinationResult }),
  searchPlaces.extend({ result: searchPlacesResult }),
  getWeather.extend({ result: getWeatherResult }),
  getFxRate.extend({ result: getFxRateResult }),
  calculateBudget.extend({ result: calculateBudgetResult }),
  validatePlan.extend({
    result: toolResult(validationResultSchema),
  }),
  saveItinerary.extend({
    result: toolResult(z.strictObject({ tripId: tripIdSchema })),
  }),
]);

export const evidenceSchema = z.strictObject({
  places: z.array(attractionSchema).max(maxPlaceResults),
  weather: weatherEvidenceSchema.nullable(),
  fx: z.array(fxEvidenceSchema).max(42),
});
