import type { TripRequest } from "../schemas/trip";
import { planGuest } from "../planner/guest";
import { failure } from "../schemas/errors";

export const guestExample = {
  kind: "structured",
  constraints: {
    cityId: "paris",
    schedule: {
      kind: "dates",
      dates: { startDate: "2027-04-12", endDate: "2027-04-13" },
    },
    partySize: 2,
    preferences: {
      interests: ["museum"],
      pace: "relaxed",
      preferIndoorsInRain: true,
    },
    budget: {
      limit: { currency: "EUR", minorUnits: 18000 },
      includedCategories: ["activities", "food", "local_transport"],
      dailyFoodEstimate: {
        currency: "EUR",
        per: "person",
        lowMinorUnits: 1500,
        highMinorUnits: 2400,
      },
      dailyLocalTransportEstimate: {
        currency: "EUR",
        per: "person",
        lowMinorUnits: 400,
        highMinorUnits: 800,
      },
    },
  },
} satisfies TripRequest;

export function parseTripJson(json: string) {
  if (json.length > 12_000)
    return {
      status: "invalid" as const,
      message: "Trip request JSON is too large.",
    };
  let input: unknown;
  try {
    input = JSON.parse(json);
  } catch {
    return { status: "invalid" as const, message: "Enter valid JSON." };
  }
  return { status: "parsed" as const, input };
}

export async function submitGuest(json: string, usePublicData: boolean) {
  const parsed = parseTripJson(json);
  if (parsed.status === "invalid") return parsed;
  return planGuest(
    parsed.input,
    usePublicData
      ? undefined
      : {
          getWeather: () => failure("unavailable_data"),
          getFxRate: () => failure("unavailable_data"),
        },
  );
}
