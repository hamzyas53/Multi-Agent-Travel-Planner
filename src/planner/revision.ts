import type { z } from "zod";
import {
  itineraryRevisionSchema,
  savedItinerarySchema,
} from "../schemas/itinerary";
import type { SimulatedState, TripState } from "../schemas/run";
import { getCity } from "../tools/catalog";
import {
  requiredFxBases,
  type Evidence,
  type Place,
  type Trip,
} from "./evidence";
import {
  buildItinerary,
  minutes,
  timeWindows,
  visitKey,
  type Draft,
} from "./itinerary";
import { validateItinerary } from "./validate";

export type Revision = z.infer<typeof itineraryRevisionSchema>;
export type Review = ReturnType<typeof reviewRevision>;

export function reviewRevision(revision: Revision, evidence: Evidence) {
  const { validation, budget } = validateItinerary(
    revision.draft,
    revision.constraints,
    evidence,
  );
  const complete =
    validation.status === "passed" &&
    budget?.status === "within_budget" &&
    !validation.issues.some(({ code }) => code === "incomplete_schedule");
  return { revision, evidence, validation, budget, complete };
}

function revise(
  trip: Trip,
  draft: Draft,
  evidence: Evidence,
  previous?: Revision,
) {
  return reviewRevision(
    itineraryRevisionSchema.parse({
      tripId: previous?.tripId ?? crypto.randomUUID(),
      revision: previous ? previous.revision + 1 : 1,
      createdAt: new Date().toISOString(),
      constraints: trip,
      draft,
      approval: { status: "pending" },
    }),
    evidence,
  );
}

export function reviewRun(
  state: TripState | SimulatedState,
  previous?: Revision,
) {
  if (state.candidate && state.confirmedTrip)
    return revise(
      state.confirmedTrip,
      state.candidate,
      state.evidence,
      previous,
    );
}

export function approveReview(
  review: Review,
  at = new Date().toISOString(),
): Review | undefined {
  const current = reviewRevision(review.revision, review.evidence);
  if (!current.complete || current.validation.status !== "passed") return;
  const saved = savedItinerarySchema.parse({
    schemaVersion: 1,
    itinerary: {
      ...current.revision,
      validation: current.validation,
      approval: { status: "approved", revision: current.revision.revision, at },
    },
  });
  const { validation, ...revision } = saved.itinerary;
  return { ...current, revision, validation };
}

function hasStructuralErrors(review: Review) {
  return review.validation.issues.some(
    ({ code, severity }) => severity === "error" && code !== "budget_exceeded",
  );
}

export function applyConstraints(review: Review, trip: Trip) {
  const { revision, evidence } = review;
  const previous = revision.constraints;
  if (
    trip.cityId !== previous.cityId ||
    trip.dates.startDate !== previous.dates.startDate ||
    trip.dates.endDate !== previous.dates.endDate ||
    trip.preferences.pace !== previous.preferences.pace
  )
    return;

  const bases = requiredFxBases(trip, evidence.places);
  return revise(
    trip,
    revision.draft,
    {
      ...evidence,
      fx: evidence.fx.filter(
        ({ base, quote }) =>
          bases.includes(base) && quote === trip.budget.limit.currency,
      ),
    },
    revision,
  );
}

export function regenerateDay(review: Review, date: string) {
  const { revision, evidence } = review;
  const { constraints, draft } = revision;
  if (!draft.days.some((day) => day.date === date)) return;
  const rebuilt = buildItinerary(
    constraints,
    evidence,
    getCity(constraints.cityId).coordinates,
    false,
    draft.days.filter((day) => day.date !== date),
  );
  const day = rebuilt.days.find((day) => day.date === date);
  if (day?.slots.length !== timeWindows(constraints.preferences.pace).length)
    return;
  const next = revise(constraints, rebuilt, evidence, revision);
  if (
    !hasStructuralErrors(next) &&
    next.validation.status === "passed" &&
    (!review.complete || next.complete)
  )
    return next;
}

type Edit =
  | { kind: "remove" }
  | { kind: "move"; offset: -1 | 1 }
  | { kind: "swap"; placeId: string };
type Slot = Draft["days"][number]["slots"][number];

function slotWindow(trip: Trip, slot: Slot) {
  return timeWindows(trip.preferences.pace).find(
    ([start, end]) => slot.startTime >= start && slot.endTime <= end,
  );
}

export function swapOptions(review: Review, slot: Slot) {
  const window = slotWindow(review.revision.constraints, slot);
  if (!window) return [];
  const used = new Set(
    review.revision.draft.days.flatMap(({ slots }) =>
      slots.flatMap((other) => [
        visitKey(other.placeId),
        ...(other !== slot && other.alternativePlaceId
          ? [visitKey(other.alternativePlaceId)]
          : []),
      ]),
    ),
  );
  return review.evidence.places
    .filter(
      (place) =>
        !used.has(visitKey(place.id)) &&
        (place.visitDuration?.minutes ?? Infinity) <=
          minutes(window[1]) - minutes(window[0]),
    )
    .sort((a, b) => a.name.localeCompare(b.name, "en"));
}

function fit(
  slot: Slot,
  window: readonly [string, string] | undefined,
  places: Map<string, Place>,
) {
  const duration = places.get(slot.placeId)?.visitDuration?.minutes;
  if (!window || !duration) return;
  const [start, end] = window;
  const room = minutes(end) - minutes(start);
  if (duration > room) return;
  const alternativeDuration = slot.alternativePlaceId
    ? places.get(slot.alternativePlaceId)?.visitDuration?.minutes
    : undefined;
  const alternativeFits =
    alternativeDuration !== undefined && alternativeDuration <= room;
  const finish =
    minutes(start) +
    Math.max(duration, alternativeFits ? alternativeDuration : 0);
  const endTime = `${String(Math.floor(finish / 60)).padStart(2, "0")}:${String(finish % 60).padStart(2, "0")}`;
  return {
    ...slot,
    startTime: start,
    endTime,
    alternativePlaceId: alternativeFits ? slot.alternativePlaceId : undefined,
  };
}

export function editActivity(
  review: Review,
  date: string,
  index: number,
  edit: Edit,
) {
  const { revision, evidence } = review;
  const { draft, constraints } = revision;
  const day = draft.days.find((day) => day.date === date);
  const slot = day?.slots[index];
  if (!slot || !day) return;
  const slots = [...day.slots];
  const places = new Map(evidence.places.map((place) => [place.id, place]));
  if (edit.kind === "remove") {
    slots.splice(index, 1);
  } else if (edit.kind === "swap") {
    const place = swapOptions(review, slot).find(
      ({ id }) => id === edit.placeId,
    );
    if (!place) return;
    const replacement = fit(
      {
        placeId: place.id,
        cost: place.admission,
        startTime: slot.startTime,
        endTime: slot.endTime,
        alternativePlaceId: slot.placeId,
      },
      slotWindow(constraints, slot),
      places,
    );
    if (!replacement) return;
    slots[index] = replacement;
  } else {
    const nextIndex = index + edit.offset;
    const target = slots[nextIndex];
    if (!target) return;
    const earlier = fit(target, slotWindow(constraints, slot), places);
    const later = fit(slot, slotWindow(constraints, target), places);
    if (!earlier || !later) return;
    slots[index] = earlier;
    slots[nextIndex] = later;
  }
  const next = revise(
    constraints,
    {
      ...draft,
      explanation:
        "Manually revised catalog schedule. Check venue access and hours before visiting.",
      days: draft.days.map((existing) =>
        existing === day ? { date, slots } : existing,
      ),
    },
    evidence,
    revision,
  );
  if (!hasStructuralErrors(next)) return next;
}
