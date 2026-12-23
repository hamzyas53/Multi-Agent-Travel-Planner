import { errorMessage } from "../schemas/errors";
import {
  addCalendarDays,
  confirmedTripSchema,
  tripRequestSchema,
} from "../schemas/trip";
import type { clarificationRequestSchema } from "../schemas/planner";
import { resolveDestination as operation } from "../schemas/tools";
import { resolveDestination } from "../tools/catalog";
import { z } from "zod";
import type { errorCodeSchema } from "../schemas/errors";

const structured = tripRequestSchema.options[1];
const rawRequest = z.discriminatedUnion("kind", [
  structured.extend({
    constraints: structured.shape.constraints.extend({
      cityId: operation.shape.args.shape.query,
    }),
  }),
  tripRequestSchema.options[0],
]);
type Field = z.infer<typeof clarificationRequestSchema>["fields"][number];
const fields: Field[] = [
  "cityId",
  "dates",
  "partySize",
  "preferences",
  "budget",
];

function clarify(
  fields: Field[],
  question: string,
  reason: z.infer<typeof errorCodeSchema> = "invalid_input",
) {
  return {
    status: "clarification" as const,
    clarification: { status: "required" as const, fields, question },
    reason,
  };
}

/** Accepts the shared request shape plus supported city aliases. */
export function processTripInput(
  input: unknown,
  resolve: (args: {
    query: string;
  }) => ReturnType<typeof resolveDestination> = resolveDestination,
) {
  const parsed = rawRequest.safeParse(input);
  if (!parsed.success) {
    const affected = parsed.error.issues.map(({ path }) =>
      path[1] === "schedule" ? "dates" : path[1],
    );
    const relevant = fields.filter((field) => affected.includes(field));
    return clarify(
      relevant.length ? relevant : fields,
      "Check the structured trip fields, including dates, party size, preferences and budget.",
    );
  }
  if (parsed.data.kind === "text")
    return clarify(fields, "Enter the trip details in the structured request.");

  const {
    schedule,
    cityId: query,
    preferences,
    budget,
    partySize,
  } = parsed.data.constraints;
  if (schedule.kind === "duration" && !schedule.startDate)
    return clarify(
      ["dates"],
      "Which destination-local date should the trip start?",
    );
  const dates =
    schedule.kind === "dates"
      ? schedule.dates
      : {
          startDate: schedule.startDate!,
          endDate: addCalendarDays(schedule.startDate!, schedule.days - 1),
        };
  if (!confirmedTripSchema.shape.dates.safeParse(dates).success)
    return clarify(["dates"], "Choose local dates spanning one to seven days.");

  const { includedCategories } = budget;
  if (
    (budget.lodgingEstimate && !includedCategories.includes("lodging")) ||
    (budget.flightEstimate && !includedCategories.includes("flights")) ||
    (budget.dailyFoodEstimate && !includedCategories.includes("food")) ||
    (budget.dailyLocalTransportEstimate &&
      !includedCategories.includes("local_transport"))
  )
    return clarify(
      ["budget"],
      "Include the categories for the supplied estimates, or clear those estimates.",
    );

  const resolved = resolve({ query });
  if (!resolved.ok)
    return clarify(
      ["cityId"],
      errorMessage(resolved.error.code),
      resolved.error.code,
    );
  const destination = resolved.data;
  if (
    [budget.dailyFoodEstimate, budget.dailyLocalTransportEstimate].some(
      (estimate) => estimate && estimate.currency !== destination.localCurrency,
    )
  )
    return clarify(
      ["budget"],
      `Enter daily food and transport estimates in ${destination.localCurrency}.`,
    );

  const confirmedTrip = confirmedTripSchema.parse({
    cityId: destination.cityId,
    dates,
    partySize,
    budget,
    preferences: {
      ...preferences,
      interests: [...new Set(preferences.interests)],
    },
  });
  const request = structured.parse({
    kind: "structured",
    constraints: { ...parsed.data.constraints, cityId: destination.cityId },
  });
  return { status: "confirmed" as const, request, confirmedTrip, destination };
}
