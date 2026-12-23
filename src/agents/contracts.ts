import type { z } from "zod";
import { failure } from "../schemas/errors";
import type { groundedProposalSchema } from "../schemas/planner";
import type {
  validationIssueSchema,
  validationResultSchema,
} from "../schemas/itinerary";
import { maxToolExecutions } from "../schemas/tools";
import type { DataOperation, Destination } from "../planner/coordinator";
import {
  isRainLikely,
  requiredFxBases,
  type Evidence,
  type Trip,
} from "../planner/evidence";
import type { Draft } from "../planner/itinerary";

export type Proposal = z.infer<typeof groundedProposalSchema>;
export type Issue = z.infer<typeof validationIssueSchema>;
export type Validation = z.infer<typeof validationResultSchema>;

export function possibleFxBases(trip: Trip, destination: Destination) {
  const bases = new Set(requiredFxBases(trip, []));
  if (
    trip.budget.includedCategories.includes("activities") &&
    destination.localCurrency !== trip.budget.limit.currency
  )
    bases.add(destination.localCurrency);
  return bases;
}

/** Validate intent against confirmed requirements before executing any selected operation. */
export function validateToolPlan(
  operations: DataOperation[],
  trip: Trip,
  destination: Destination,
  toolExecutions: number,
) {
  if (
    operations[0]?.name !== "search_places" ||
    operations.length + toolExecutions + 1 > maxToolExecutions
  )
    return failure("invalid_response");

  const seen = new Set<string>();
  const fxBases = possibleFxBases(trip, destination);
  for (const operation of operations) {
    const key =
      operation.name === "get_fx_rate" ? operation.args.base : operation.name;
    if (seen.has(key)) return failure("invalid_response");
    seen.add(key);
    switch (operation.name) {
      case "search_places":
        if (operation.args.cityId !== trip.cityId)
          return failure("invalid_response");
        break;
      case "get_weather": {
        const { cityId, dates, coordinates } = operation.args;
        if (
          cityId !== trip.cityId ||
          dates.startDate !== trip.dates.startDate ||
          dates.endDate !== trip.dates.endDate ||
          (coordinates &&
            (coordinates.latitude !== destination.coordinates.latitude ||
              coordinates.longitude !== destination.coordinates.longitude))
        )
          return failure("invalid_response");
        break;
      }
      case "get_fx_rate":
        if (
          !fxBases.has(operation.args.base) ||
          operation.args.quote !== trip.budget.limit.currency
        )
          return failure("invalid_response");
        break;
    }
  }
  return { ok: true as const };
}

const explanations = {
  pace_windows: "Activities use the trip's local planning windows.",
  indoor_for_rain:
    "An indoor visit is scheduled on a date with likely rain in the supplied forecast.",
  budget_priority:
    "The draft prioritizes affordability. The estimate uses the confirmed budget and available costs.",
};

export function failedCheck(
  code: Issue["code"],
  explanation: string,
  correctionPossible: boolean,
): Validation {
  return {
    status: "failed",
    issues: [{ code, severity: "error", explanation, correctionPossible }],
  };
}

/** Attach application-owned cost records. The Phase 3 gate checks every activity and alternative ID. */
export function groundProposal(proposal: Proposal, evidence: Evidence) {
  const places = new Map(evidence.places.map((place) => [place.id, place]));
  const weather =
    evidence.weather?.days.filter((day) => day.status === "available") ?? [];
  const unsupported =
    proposal.weatherDates.some(
      (date) => !weather.some((day) => day.date === date),
    ) ||
    proposal.fxPairs.some(
      ({ base, quote }) =>
        !evidence.fx.some(
          (rate) =>
            rate.status === "available" &&
            rate.base === base &&
            rate.quote === quote,
        ),
    );
  const unsupportedRain =
    proposal.tradeOff === "indoor_for_rain" &&
    !proposal.days.some(
      ({ date, slots }) =>
        proposal.weatherDates.includes(date) &&
        weather.some((day) => day.date === date && isRainLikely(day)) &&
        slots.some(({ placeId }) => places.get(placeId)?.setting === "indoor"),
    );
  if (unsupported || unsupportedRain)
    return {
      validation: failedCheck(
        "invalid_evidence",
        "The proposal cites unsupported weather or FX evidence.",
        true,
      ),
    };

  const draft: Draft = {
    cityId: proposal.cityId,
    explanation: explanations[proposal.tradeOff],
    days: proposal.days.map(({ date, slots }) => ({
      date,
      slots: slots.map((slot) => ({
        ...slot,
        cost: places.get(slot.placeId)?.admission ?? {
          status: "unknown",
          reason: "missing_price",
        },
      })),
    })),
  };
  return { draft };
}
