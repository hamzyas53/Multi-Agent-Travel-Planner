import { getCity } from "../tools/catalog";
import type { Evidence, Trip } from "./evidence";
import { buildItinerary, type Draft } from "./itinerary";
import { validateItinerary } from "./validate";

type Checked = ReturnType<typeof validateItinerary>;

export function canCorrect(checked: Checked): boolean {
  return checked.validation.issues.some(
    ({ correctionPossible }) => correctionPossible,
  );
}

/** Caller supplies the first verdict and may attempt one rebuild using the same evidence. */
export function correctItinerary(
  checked: Checked,
  trip: Trip,
  evidence: Evidence,
  validate = validateItinerary,
) {
  if (!canCorrect(checked)) return { status: "skipped" as const };
  const repairingHardViolation = checked.validation.issues.some(
    ({ code, severity }) => severity === "error" && code !== "budget_exceeded",
  );
  const draft: Draft = buildItinerary(
    trip,
    evidence,
    getCity(trip.cityId).coordinates,
    !repairingHardViolation,
  );
  const next = validate(draft, trip, evidence);
  const previousBudget = checked.budget;
  const nextBudget = next.budget;
  const improvedBudget =
    previousBudget &&
    previousBudget.status !== "incomplete" &&
    nextBudget &&
    nextBudget.status !== "incomplete" &&
    (nextBudget.estimatedTotal.highMinorUnits <
      previousBudget.estimatedTotal.highMinorUnits ||
      (nextBudget.estimatedTotal.highMinorUnits ===
        previousBudget.estimatedTotal.highMinorUnits &&
        nextBudget.estimatedTotal.lowMinorUnits <
          previousBudget.estimatedTotal.lowMinorUnits));
  if (
    next.validation.status === "passed" &&
    (repairingHardViolation || improvedBudget)
  )
    return { status: "applied" as const, draft, checked: next };
  return { status: "unresolved" as const, validation: next.validation };
}
