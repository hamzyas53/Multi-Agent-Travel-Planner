import { guestExample } from "./guest";
import {
  inclusiveDays,
  tripRequestSchema,
  type TripRequest,
} from "../schemas/trip";
import type { Trip } from "../planner/evidence";
import { processTripInput } from "../planner/input";

type Structured = Extract<TripRequest, { kind: "structured" }>["constraints"];
type Range = {
  low: string;
  high: string;
  currency: Trip["budget"]["limit"]["currency"];
  per: "person" | "party";
};
type Estimate = { amount: string; currency: Range["currency"] };
export type TripFields = {
  cityId: Trip["cityId"];
  schedule: "dates" | "duration";
  startDate: string;
  endDate: string;
  days: string;
  partySize: string;
  interests: Trip["preferences"]["interests"];
  pace: Trip["preferences"]["pace"];
  setting: "" | "indoor" | "outdoor";
  rain: boolean;
  amount: string;
  currency: Range["currency"];
  categories: Trip["budget"]["includedCategories"];
  food: Range;
  transport: Range;
  lodging: Estimate;
  flights: Estimate;
};

export function tripFields({
  cityId,
  dates,
  partySize,
  preferences,
  budget,
}: Trip): TripFields {
  function major(amount: number) {
    return (
      String(Math.floor(amount / 100)) +
      "." +
      String(amount % 100).padStart(2, "0")
    );
  }
  function daily(estimate?: Trip["budget"]["dailyFoodEstimate"]): Range {
    return estimate
      ? {
          low: major(estimate.lowMinorUnits),
          high: major(estimate.highMinorUnits),
          currency: estimate.currency,
          per: estimate.per,
        }
      : { low: "", high: "", currency: budget.limit.currency, per: "person" };
  }
  return {
    cityId,
    schedule: "dates",
    ...dates,
    days: String(inclusiveDays(dates.startDate, dates.endDate)),
    partySize: String(partySize),
    interests: preferences.interests,
    pace: preferences.pace,
    setting: preferences.setting ?? "",
    rain: preferences.preferIndoorsInRain,
    amount: major(budget.limit.minorUnits),
    currency: budget.limit.currency,
    categories: budget.includedCategories,
    food: daily(budget.dailyFoodEstimate),
    transport: daily(budget.dailyLocalTransportEstimate),
    lodging: {
      amount: budget.lodgingEstimate
        ? major(budget.lodgingEstimate.minorUnits)
        : "",
      currency: budget.lodgingEstimate?.currency ?? budget.limit.currency,
    },
    flights: {
      amount: budget.flightEstimate
        ? major(budget.flightEstimate.minorUnits)
        : "",
      currency: budget.flightEstimate?.currency ?? budget.limit.currency,
    },
  };
}

const example = guestExample.constraints;
const paris = tripFields({ ...example, dates: example.schedule.dates });
export const tripPresets = {
  paris,
  athens: {
    ...paris,
    cityId: "athens",
    interests: ["culture", "sightseeing"],
    amount: "240",
    categories: ["food", "local_transport"],
  },
  budapest: {
    ...paris,
    cityId: "budapest",
    pace: "balanced",
    interests: ["culture", "park"],
    amount: "90000",
    currency: "HUF",
    categories: ["food", "local_transport"],
    food: { low: "6500", high: "9500", currency: "HUF", per: "person" },
    transport: { low: "1500", high: "2200", currency: "HUF", per: "person" },
    lodging: { amount: "", currency: "HUF" },
    flights: { amount: "", currency: "HUF" },
  },
} satisfies Record<string, TripFields>;

function minorUnits(value: string) {
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(value.trim());
  return match ? Number(match[1] + (match[2] ?? "").padEnd(2, "0")) : NaN;
}

const paths: Record<string, keyof TripFields | "form"> = {
  cityId: "cityId",
  partySize: "partySize",
  "schedule.dates.startDate": "startDate",
  "schedule.startDate": "startDate",
  "schedule.dates.endDate": "endDate",
  "schedule.days": "days",
  "budget.limit.minorUnits": "amount",
  "budget.limit.currency": "currency",
  "budget.includedCategories": "categories",
  "budget.dailyFoodEstimate": "food",
  "budget.dailyLocalTransportEstimate": "transport",
  "budget.lodgingEstimate": "lodging",
  "budget.flightEstimate": "flights",
  "preferences.interests": "interests",
  "preferences.pace": "pace",
};
export type FieldErrors = Partial<Record<(typeof paths)[string], string>>;

export function parseTripFields(
  fields: TripFields,
):
  | { request: { kind: "structured"; constraints: Structured }; trip: Trip }
  | { errors: FieldErrors } {
  function daily({ low, high, currency, per }: Range) {
    if (low.trim() || high.trim())
      return {
        lowMinorUnits: minorUnits(low),
        highMinorUnits: minorUnits(high),
        currency,
        per,
      };
  }
  function estimate({ amount, currency }: Estimate) {
    if (amount.trim()) return { currency, minorUnits: minorUnits(amount) };
  }
  const parsed = tripRequestSchema.safeParse({
    kind: "structured",
    constraints: {
      cityId: fields.cityId,
      schedule:
        fields.schedule === "dates"
          ? {
              kind: "dates",
              dates: { startDate: fields.startDate, endDate: fields.endDate },
            }
          : {
              kind: "duration",
              startDate: fields.startDate,
              days: Number(fields.days),
            },
      partySize: Number(fields.partySize),
      preferences: {
        interests: fields.interests,
        pace: fields.pace,
        preferIndoorsInRain: fields.rain,
        setting: fields.setting || undefined,
      },
      budget: {
        limit: {
          currency: fields.currency,
          minorUnits: minorUnits(fields.amount),
        },
        includedCategories: fields.categories,
        dailyFoodEstimate: fields.categories.includes("food")
          ? daily(fields.food)
          : undefined,
        dailyLocalTransportEstimate: fields.categories.includes(
          "local_transport",
        )
          ? daily(fields.transport)
          : undefined,
        lodgingEstimate: fields.categories.includes("lodging")
          ? estimate(fields.lodging)
          : undefined,
        flightEstimate: fields.categories.includes("flights")
          ? estimate(fields.flights)
          : undefined,
      },
    },
  });
  if (parsed.success && parsed.data.kind === "structured") {
    const checked = processTripInput(parsed.data);
    if (checked.status === "confirmed")
      return { request: parsed.data, trip: checked.confirmedTrip };
    return {
      errors: {
        [checked.clarification.fields.includes("dates") ? "startDate" : "form"]:
          checked.clarification.question,
      },
    };
  }
  const errors: FieldErrors = {};
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const path = issue.path.slice(1).join(".");
      const field = Object.keys(paths).find(
        (key) => path === key || path.startsWith(key + "."),
      );
      const mapped = (field && paths[field]) || "form";
      const messages: FieldErrors = {
        partySize: "Enter a whole number from 1 to 6.",
        days: "Enter a whole number from 1 to 7.",
        startDate: "Enter a valid start date.",
        endDate:
          "Enter an end date within 7 days of the start, including both dates.",
        amount: "Enter a nonnegative amount with up to two decimal places.",
        categories: "Select at least one expense.",
        food: "Enter both amounts, with the high estimate at least the low estimate.",
        transport:
          "Enter both amounts, with the high estimate at least the low estimate.",
        lodging: "Enter a nonnegative amount with up to two decimal places.",
        flights: "Enter a nonnegative amount with up to two decimal places.",
      };
      errors[mapped] ??= messages[mapped] ?? "Check this selection.";
    }
  }
  return { errors };
}
