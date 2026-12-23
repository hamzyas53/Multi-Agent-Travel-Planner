import type { z } from "zod";
import {
  budgetResultSchema,
  itineraryDraftSchema,
  type validationIssueSchema,
  type validationResultSchema,
} from "../schemas/itinerary";
import { evidenceSchema } from "../schemas/tools";
import { confirmedTripSchema, tripDays } from "../schemas/trip";
import { calculateBudget } from "../tools/budget";
import { getCity, matchesCatalogPlace } from "../tools/catalog";
import {
  budgetInputs,
  matchesFx,
  matchesWeather,
  requiredFxBases,
} from "./evidence";
import { minutes, timeWindows, visitKey, type Draft } from "./itinerary";

type Issue = z.infer<typeof validationIssueSchema>;
type Budget = z.infer<typeof budgetResultSchema>;
type Verdict = z.infer<typeof validationResultSchema>;

function result(
  issues: Issue[],
  budget?: Budget,
): { validation: Verdict; budget?: Budget } {
  if (issues.some(({ severity }) => severity === "error"))
    return { validation: { status: "failed", issues }, budget };
  return {
    validation: {
      status: "passed",
      issues: issues.map((issue) => ({ ...issue, severity: "warning" })),
    },
    budget,
  };
}

/** Validate a costed candidate against confirmed constraints and app-owned tool evidence. */
export function validateItinerary(
  candidate: unknown,
  constraints: unknown,
  toolEvidence: unknown,
  claimedBudget?: unknown,
  calculate = calculateBudget,
) {
  const issues: Issue[] = [];
  function issue(
    code: Issue["code"],
    field: string,
    explanation: string,
    options: Partial<
      Pick<Issue, "date" | "placeId" | "severity" | "correctionPossible">
    > = {},
  ) {
    issues.push({
      code,
      severity: "error",
      field,
      explanation,
      correctionPossible: false,
      ...options,
    });
  }
  const parsedDraft = itineraryDraftSchema.safeParse(candidate);
  const parsedTrip = confirmedTripSchema.safeParse(constraints);
  const parsedEvidence = evidenceSchema.safeParse(toolEvidence);
  for (const [field, parsed] of [
    ["draft", parsedDraft],
    ["constraints", parsedTrip],
    ["evidence", parsedEvidence],
  ] as const) {
    if (!parsed.success) {
      for (const problem of parsed.error.issues.slice(0, 12)) {
        const path = [field, ...problem.path].join(".").slice(0, 160);
        issue(
          "invalid_schema",
          path,
          "The field is missing or has an invalid representation.",
          {
            correctionPossible: field === "draft",
          },
        );
      }
    }
  }
  if (!parsedDraft.success || !parsedTrip.success || !parsedEvidence.success)
    return result(issues);
  const { data: draft } = parsedDraft;
  const { data: trip } = parsedTrip;
  const { data: evidence } = parsedEvidence;
  const city = getCity(trip.cityId);
  const warning = { severity: "warning" } as const;
  const repairable = { correctionPossible: true };
  if (draft.cityId !== trip.cityId)
    issue(
      "destination_mismatch",
      "draft.cityId",
      "Use the confirmed destination.",
      repairable,
    );

  const places = new Map(evidence.places.map((place) => [place.id, place]));
  if (
    places.size !== evidence.places.length ||
    evidence.places.some(
      (place) => place.cityId !== trip.cityId || !matchesCatalogPlace(place),
    )
  ) {
    issue(
      "invalid_evidence",
      "evidence.places",
      "Place evidence must match unique records in the confirmed city's catalog.",
    );
    return result(issues);
  }
  if (
    evidence.weather &&
    !matchesWeather(evidence.weather, trip, city.timeZone)
  )
    issue(
      "invalid_evidence",
      "evidence.weather",
      "Weather coverage or provenance does not match the confirmed trip.",
    );
  const bases = requiredFxBases(trip, evidence.places);
  if (
    new Set(evidence.fx.map(({ base }) => base)).size !== evidence.fx.length ||
    evidence.fx.some(
      (rate) =>
        !bases.includes(rate.base) ||
        !matchesFx(rate, rate.base, trip.budget.limit.currency),
    )
  ) {
    issue(
      "invalid_evidence",
      "evidence.fx",
      "FX pairs, dates or provenance do not match the requested conversions.",
    );
    return result(issues);
  }
  const dates = tripDays(trip.dates);
  const datesMatch =
    draft.days.length === dates.length &&
    draft.days.every(({ date }, index) => date === dates[index]);
  if (!datesMatch)
    issue(
      "outside_trip_dates",
      "draft.days",
      "Include each confirmed local date once and in order.",
      repairable,
    );

  const used = new Set<string>();
  const windows = timeWindows(trip.preferences.pace);
  let missingSlots = 0;
  let missingPlace = false;
  const costedDays: Draft["days"] = [];
  for (const [dayIndex, { date, slots }] of draft.days.entries()) {
    const dayField = `draft.days.${dayIndex}.slots`;
    const usedWindows = new Set<number>();
    const sorted = [...slots].sort((a, b) =>
      a.startTime.localeCompare(b.startTime, "en"),
    );
    let latestEnd = "";
    for (const slot of sorted) {
      if (slot.startTime < latestEnd)
        issue(
          "overlapping_slots",
          dayField,
          "Activities on this date overlap.",
          { date, placeId: slot.placeId, ...repairable },
        );
      if (slot.endTime > latestEnd) latestEnd = slot.endTime;
    }
    const costedSlots: typeof slots = [];
    for (const [slotIndex, slot] of slots.entries()) {
      const field = `${dayField}.${slotIndex}`;
      const { placeId, startTime, endTime, alternativePlaceId } = slot;
      const slotDetails = { date, placeId, ...repairable };
      const windowIndex = windows.findIndex(
        ([start, end]) => startTime >= start && endTime <= end,
      );
      if (windowIndex === -1 || usedWindows.has(windowIndex))
        issue(
          "invalid_time_slot",
          field,
          "Use one non-overlapping activity per window for the selected pace.",
          slotDetails,
        );
      else usedWindows.add(windowIndex);

      for (const [id, key] of [
        [placeId, "placeId"],
        [alternativePlaceId, "alternativePlaceId"],
      ] as const) {
        if (!id) continue;
        const activityField = `${field}.${key}`;
        const place = places.get(id);
        if (!place) {
          missingPlace ||= key === "placeId";
          issue(
            "unsupported_place",
            activityField,
            "Use a place retrieved for the confirmed city.",
            { ...slotDetails, placeId: id },
          );
          continue;
        }
        const group = visitKey(id);
        if (used.has(group))
          issue(
            "duplicate_activity",
            activityField,
            "This place or its parent site is already used in the itinerary.",
            { ...slotDetails, placeId: id },
          );
        used.add(group);
        if (
          !place.visitDuration ||
          minutes(endTime) - minutes(startTime) < place.visitDuration.minutes
        )
          issue(
            "invalid_visit_duration",
            activityField,
            "Allow the catalog's estimated visit duration.",
            { ...slotDetails, placeId: id },
          );
        if (key === "placeId") {
          if (JSON.stringify(slot.cost) !== JSON.stringify(place.admission))
            issue(
              "cost_mismatch",
              `${field}.cost`,
              "Use the catalog admission cost and its stated basis.",
              slotDetails,
            );
          costedSlots.push({ ...slot, cost: place.admission });
        }
      }
    }
    costedDays.push({ date, slots: costedSlots });
    if (usedWindows.size < windows.length) {
      missingSlots += windows.length - usedWindows.size;
      issue(
        "incomplete_schedule",
        dayField,
        "Some pace windows have no suitable catalog activity.",
        { date, ...warning },
      );
    }
  }

  if (places.size === 0)
    issue(
      "missing_evidence",
      "evidence.places",
      "No suitable attraction evidence was retrieved.",
      warning,
    );
  if (
    !evidence.weather ||
    evidence.weather.days.some(({ status }) => status !== "available")
  )
    issue(
      "missing_forecast",
      "evidence.weather",
      "Some dates have stale or unavailable forecast evidence.",
      warning,
    );
  if (used.size > 0)
    issue(
      "unverified_hours",
      "draft.days",
      "Venue hours and visitor access need confirmation.",
      warning,
    );
  if (!datesMatch || missingPlace || draft.cityId !== trip.cityId)
    return result(issues);

  const computed = calculate({
    draft: { ...draft, days: costedDays },
    ...budgetInputs(trip, evidence),
    unplannedActivities: missingSlots,
  });
  if (!computed.ok) {
    issue(
      "budget_mismatch",
      "budget",
      "The budget could not be calculated safely from the confirmed evidence.",
    );
    return result(issues);
  }
  const budget = computed.data;
  const canReduceAdmission =
    budget.breakdown?.some(
      ({ category, estimate }) =>
        category === "activities" && estimate.highMinorUnits > 0,
    ) ?? false;
  if (claimedBudget !== undefined) {
    const claimed = budgetResultSchema.safeParse(claimedBudget);
    if (
      !claimed.success ||
      JSON.stringify(claimed.data) !== JSON.stringify(budget)
    )
      issue(
        "budget_mismatch",
        "budget",
        "The supplied totals differ from the recalculated budget.",
        repairable,
      );
  }
  if (budget.status === "incomplete") {
    const reasons = new Set(budget.missingCosts?.map(({ reason }) => reason));
    if (reasons.has("missing_fx"))
      issue(
        "missing_fx",
        "budget",
        "Some required conversions lack a usable FX snapshot.",
        warning,
      );
    if ([...reasons].some((reason) => reason !== "missing_fx"))
      issue(
        "missing_cost",
        "budget",
        "Some included costs or activities have incomplete price evidence.",
        warning,
      );
  }
  if (
    budget.status === "over_budget" ||
    (budget.status === "incomplete" &&
      budget.knownSubtotal.minorUnits > trip.budget.limit.minorUnits)
  ) {
    issue(
      "budget_exceeded",
      "budget",
      "The low estimate exceeds the confirmed budget.",
      {
        correctionPossible: canReduceAdmission,
      },
    );
  } else if (budget.status === "uncertain") {
    issue(
      "budget_uncertain",
      "budget",
      "The estimate range crosses the confirmed budget.",
      { ...warning, correctionPossible: canReduceAdmission },
    );
  }
  return result(issues, budget);
}
