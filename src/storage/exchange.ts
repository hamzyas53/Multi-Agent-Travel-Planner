import { z } from "zod";
import {
  recordIdSchema,
  fxEvidenceSchema,
  weatherEvidenceSchema,
  maxFreshFxAgeDays,
} from "../schemas/evidence";
import {
  budgetResultSchema,
  itineraryRevisionSchema,
} from "../schemas/itinerary";
import { inclusiveDays } from "../schemas/trip";
import { getCatalogPlace } from "../tools/catalog";
import { reviewRevision, type Review } from "../planner/revision";
import { validateItinerary } from "../planner/validate";
import type { Evidence } from "../planner/evidence";
import { processTripInput } from "../planner/input";

export const maxDocumentBytes = 256 * 1024;
const documentSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    itinerary: itineraryRevisionSchema,
    completeness: z.enum(["complete", "partial"]),
    budget: budgetResultSchema.optional(),
    evidence: z.strictObject({
      placeIds: z.array(recordIdSchema).max(30),
      weather: weatherEvidenceSchema.nullable(),
      fx: z.array(fxEvidenceSchema).max(42),
    }),
  })
  .refine(
    ({ itinerary, completeness }) =>
      itinerary.approval.status !== "approved" || completeness === "complete",
  );

export function itineraryDocument(review: Review) {
  return documentSchema.parse({
    schemaVersion: 1,
    itinerary: review.revision,
    completeness: review.complete ? "complete" : "partial",
    budget: review.budget,
    evidence: {
      placeIds: review.evidence.places.map(({ id }) => id),
      weather: review.evidence.weather,
      fx: review.evidence.fx,
    },
  });
}

function readDocument(raw: unknown, imported: boolean) {
  const data = documentSchema.parse(raw);
  const { itinerary, evidence: snapshots } = data;
  const { dates, ...trip } = itinerary.constraints;
  if (
    processTripInput({
      kind: "structured",
      constraints: { ...trip, schedule: { kind: "dates", dates } },
    }).status !== "confirmed"
  )
    throw new Error("The itinerary has unsupported trip constraints.");
  const places = snapshots.placeIds.map((id) => {
    const place = getCatalogPlace(id);
    if (!place || place.cityId !== itinerary.constraints.cityId)
      throw new Error(
        "An attraction is missing from the current destination catalog.",
      );
    return place;
  });
  const evidence: Evidence = {
    places,
    weather: snapshots.weather,
    fx: snapshots.fx,
  };
  const checked = validateItinerary(
    itinerary.draft,
    itinerary.constraints,
    evidence,
    data.budget,
  );
  if (
    checked.validation.issues.some(
      ({ severity, code }) =>
        severity === "error" && code !== "budget_exceeded",
    )
  )
    throw new Error(
      "The itinerary has invalid dates, activities, evidence, or costs.",
    );

  if (imported) {
    // Portable snapshots have no authenticated provenance. Keep the catalog-backed schedule.
    return reviewRevision(
      {
        ...itinerary,
        tripId: crypto.randomUUID(),
        revision: 1,
        createdAt: new Date().toISOString(),
        approval: { status: "pending" },
        draft: {
          ...itinerary.draft,
          explanation:
            "Imported catalog schedule. Review the current validation and estimates.",
          days: itinerary.draft.days.map(({ date, slots }) => ({
            date,
            slots: slots.map(
              ({ placeId, startTime, endTime, alternativePlaceId, cost }) => ({
                placeId,
                startTime,
                endTime,
                alternativePlaceId,
                cost,
              }),
            ),
          })),
        },
      },
      { places, weather: null, fx: [] },
    );
  }

  const now = Date.now();
  const today = new Date(now).toISOString().slice(0, 10);
  const review = reviewRevision(itinerary, {
    places,
    weather: evidence.weather && {
      ...evidence.weather,
      days: evidence.weather.days.map((day) =>
        day.status === "available" &&
        (now - Date.parse(day.forecastAsOf) >= 3_600_000 ||
          now < Date.parse(day.forecastAsOf))
          ? { ...day, status: "stale" }
          : day,
      ),
    },
    fx: evidence.fx.map((rate) =>
      rate.status === "available" &&
      (inclusiveDays(rate.asOf, today) - 1 > maxFreshFxAgeDays ||
        now - Date.parse(rate.source.retrievedAt) >= 86_400_000 ||
        now < Date.parse(rate.source.retrievedAt))
        ? { ...rate, status: "stale" }
        : rate,
    ),
  });
  if (review.complete) return review;
  return {
    ...review,
    revision: { ...itinerary, approval: { status: "pending" as const } },
  };
}

export function restoreDocument(raw: unknown) {
  return readDocument(raw, false);
}

export async function importItinerary(file: Pick<File, "size" | "text">) {
  if (file.size > maxDocumentBytes)
    throw new Error("Choose a JSON file under 256 KiB.");
  let raw: unknown;
  try {
    raw = JSON.parse(await file.text());
  } catch {
    throw new Error("The file does not contain valid JSON.");
  }
  const version = z.object({ schemaVersion: z.literal(1) }).safeParse(raw);
  if (!version.success) throw new Error("Choose a version 1 itinerary export.");
  try {
    return readDocument(raw, true);
  } catch (error) {
    if (error instanceof z.ZodError)
      throw new Error("The file does not match the itinerary format.");
    throw error;
  }
}
