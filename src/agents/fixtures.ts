import type { TripRequest } from "../schemas/trip";

export const sampleTrip = {
  kind: "structured",
  constraints: {
    cityId: "athens",
    schedule: {
      kind: "dates",
      dates: { startDate: "2027-04-12", endDate: "2027-04-15" },
    },
    partySize: 2,
    preferences: {
      interests: ["museum", "park"],
      pace: "balanced",
      preferIndoorsInRain: true,
    },
    budget: {
      limit: { currency: "INR", minorUnits: 3_500_000 },
      includedCategories: ["activities", "food", "local_transport"],
    },
  },
} satisfies TripRequest;

/** Simulates a coordinator reply at the same unknown-data boundary as an external response. */
export function coordinatorFixture(request: TripRequest): unknown {
  if (
    request.kind === "text" ||
    request.constraints.schedule.kind === "duration"
  ) {
    const hasDuration = request.kind === "structured";
    return {
      role: "coordinator",
      decision: {
        kind: "clarify",
        clarification: {
          status: "required",
          fields: hasDuration
            ? ["dates"]
            : ["cityId", "dates", "partySize", "preferences", "budget"],
          question: hasDuration
            ? "Which local dates should the trip use?"
            : "Can you confirm the city, dates, party size, preferences and budget?",
        },
      },
    };
  }
  return {
    role: "coordinator",
    decision: {
      kind: "select_tools",
      operations: [
        {
          name: "search_places",
          args: {
            cityId: request.constraints.cityId,
            categories: request.constraints.preferences.interests,
            limit: 10,
          },
        },
      ],
    },
  };
}
