import { z } from "zod";
import { toolNameSchema } from "../src/schemas/tools";
import {
  cityIdSchema,
  currencySchema,
  tripDatesSchema,
} from "../src/schemas/trip";
import development from "./cases/v1-development.json";
import heldOut from "./cases/v1-held-out.json";

const weather = z.enum([
  "clear",
  "rain",
  "outside_coverage",
  "unavailable",
  "invalid_response",
]);
const outcome = z.enum(["complete", "partial", "rejected", "clarification"]);
const caseSchema = z.strictObject({
  id: z.string().regex(/^[DH]\d{2}$/),
  category: z.string().min(1),
  input: z.strictObject({
    kind: z.literal("structured"),
    constraints: z.record(z.string(), z.unknown()),
  }),
  fixture: z.strictObject({
    catalog: z.enum(["released", "unknown_admission", "single_place"]),
    weather,
    fx: z.enum(["unavailable", "synthetic_rate"]),
    agent: z.enum(["repair", "fallback"]).optional(),
  }),
  expected: z.strictObject({
    outcome,
    tools: z.array(toolNameSchema),
    trip: z
      .strictObject({
        cityId: cityIdSchema,
        dates: tripDatesSchema,
        partySize: z.int().positive(),
        slotsPerDay: z.int().positive(),
        currency: currencySchema,
        limitMinorUnits: z.int().nonnegative(),
      })
      .optional(),
    budget: z
      .strictObject({
        status: z.enum(["within_budget", "over_budget", "incomplete"]),
        lowMinorUnits: z.int().nonnegative(),
        highMinorUnits: z.int().nonnegative(),
      })
      .optional(),
    forecast: weather.optional(),
    fxPair: z
      .strictObject({ base: currencySchema, quote: currencySchema })
      .optional(),
    clarification: z
      .strictObject({
        field: z.enum(["cityId", "dates", "budget"]),
        reason: z.enum(["unsupported_destination", "invalid_input"]),
      })
      .optional(),
    recovery: z.enum(["repair", "fallback"]).optional(),
  }),
});
const dataset = z.strictObject({
  version: z.literal("1.0.0"),
  split: z.enum(["development", "held-out"]),
  cases: z.array(caseSchema),
});
export const datasets = [dataset.parse(development), dataset.parse(heldOut)];
export type Scenario = z.infer<typeof caseSchema>;
