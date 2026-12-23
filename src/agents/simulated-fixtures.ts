import { buildItinerary } from "../planner/itinerary";
import {
  placeSearch,
  type DataOperation,
  type Destination,
} from "../planner/coordinator";
import {
  isRainLikely,
  requiredFxBases,
  type Evidence,
  type Trip,
} from "../planner/evidence";
import { possibleFxBases, type Issue, type Proposal } from "./contracts";

type PlannerInput = {
  trip: Trip;
  destination: Destination;
  remainingDataCalls: number;
};
type ItineraryInput = {
  trip: Trip;
  evidence: Evidence;
  coordinates: Destination["coordinates"];
};

export interface SimulatedAgents {
  coordinator: (input: PlannerInput, signal: AbortSignal) => unknown;
  itinerary: (
    input: ItineraryInput &
      (
        | { operation: "draft" }
        | { operation: "repair"; issues: Issue[]; proposal?: Proposal }
      ),
    signal: AbortSignal,
  ) => unknown;
}

/** These local replies exercise the contracts and use Phase 3 scheduling as fixture data. */
export const simulatedAgents: SimulatedAgents = {
  coordinator({ trip, destination, remainingDataCalls }) {
    const bases = [...possibleFxBases(trip, destination)];
    const operations: DataOperation[] = [placeSearch(trip)];
    if (1 + bases.length < remainingDataCalls) {
      operations.push({
        name: "get_weather",
        args: {
          cityId: trip.cityId,
          dates: trip.dates,
          coordinates: destination.coordinates,
        },
      });
    }
    for (const base of bases.slice(0, remainingDataCalls - operations.length))
      operations.push({
        name: "get_fx_rate",
        args: { base, quote: trip.budget.limit.currency },
      });

    return {
      role: "coordinator",
      decision: { kind: "select_tools", operations },
    };
  },
  itinerary(input) {
    const { trip, evidence, coordinates, operation } = input;
    const budgetRepair =
      operation === "repair" &&
      input.issues.some(
        ({ code }) => code === "budget_exceeded" || code === "budget_uncertain",
      );
    const { cityId, days } = buildItinerary(
      trip,
      evidence,
      coordinates,
      budgetRepair,
    );
    const rainDates = days
      .filter(
        ({ date, slots }) =>
          trip.preferences.preferIndoorsInRain &&
          evidence.weather?.days.some(
            (day) => day.date === date && isRainLikely(day),
          ) &&
          slots.some((slot) =>
            evidence.places.some(
              (place) =>
                place.id === slot.placeId && place.setting === "indoor",
            ),
          ),
      )
      .map(({ date }) => date);
    const placesUsed = evidence.places.filter((place) =>
      days.some(({ slots }) => slots.some((slot) => slot.placeId === place.id)),
    );
    const uncertainty: Proposal["uncertainties"] = ["unverified_hours"];
    if (
      !evidence.weather ||
      evidence.weather.days.some((day) => day.status !== "available")
    )
      uncertainty.push("missing_forecast");
    if (
      trip.budget.includedCategories.includes("activities") &&
      placesUsed.some((place) => place.admission.status === "unknown")
    )
      uncertainty.push("missing_cost");
    if (
      requiredFxBases(trip, placesUsed).some(
        (base) =>
          !evidence.fx.some(
            (rate) => rate.base === base && rate.status === "available",
          ),
      )
    )
      uncertainty.push("missing_fx");
    const proposal: Proposal = {
      cityId,
      days: days.map(({ date, slots }) => ({
        date,
        slots: slots.map(
          ({ placeId, startTime, endTime, alternativePlaceId }) => ({
            placeId,
            startTime,
            endTime,
            alternativePlaceId,
          }),
        ),
      })),
      tradeOff: rainDates.length
        ? "indoor_for_rain"
        : budgetRepair
          ? "budget_priority"
          : "pace_windows",
      weatherDates: rainDates,
      fxPairs: [],
      uncertainties: uncertainty,
    };
    return { role: "itinerary", operation, proposal };
  },
};
