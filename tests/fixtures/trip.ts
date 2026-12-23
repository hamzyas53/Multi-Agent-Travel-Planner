import type { z } from "zod";
import type { itineraryDraftSchema } from "../../src/schemas/itinerary";
import type { TripState } from "../../src/schemas/run";
import type { confirmedTripSchema, TripRequest } from "../../src/schemas/trip";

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

const { schedule, ...details } = sampleTrip.constraints;
export const confirmedTrip = {
  ...details,
  dates: schedule.dates,
} satisfies z.infer<typeof confirmedTripSchema>;
export const timestamp = "2027-04-01T10:00:00Z";
export const runId = "11bcf05a-1e98-4dd6-a64f-ebac8f73fb2a";
export const unknownCost = {
  status: "unknown",
  reason: "missing_price",
} as const;
export const source = {
  kind: "fixture",
  id: "source-1",
  name: "Synthetic evidence",
  retrievedAt: timestamp,
} as const;
export const draft = {
  cityId: "athens",
  explanation: "A synthetic activity.",
  days: [
    {
      date: "2027-04-12",
      slots: [
        {
          placeId: "synthetic-museum",
          startTime: "10:00",
          endTime: "11:00",
          cost: unknownCost,
        },
      ],
    },
  ],
} satisfies z.infer<typeof itineraryDraftSchema>;

export const newRun = {
  runId,
  mode: "simulated",
  originalInput: sampleTrip,
  confirmedTrip,
  clarification: { status: "none" },
  selectedOperations: [],
  toolResults: [],
  evidence: { places: [], weather: null, fx: [] },
  revision: 1,
  approval: { status: "pending" },
  counters: { steps: 0, agentAttempts: 0, toolExecutions: 0, repairs: 0 },
} satisfies TripState;
