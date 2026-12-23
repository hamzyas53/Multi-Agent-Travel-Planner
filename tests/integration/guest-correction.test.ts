import { expect, it, vi } from "vitest";
import { planGuest } from "../../src/planner/guest";
import { failure } from "../../src/schemas/errors";
import { guestTrip } from "../fixtures/guest";

// Exercise the cheaper replacement with a synthetic catalog price. The release
// catalog has no city with both a sourced paid and a sourced cheaper attraction.
vi.mock("../../data/places.json", async (importOriginal) => {
  const { default: data } = await importOriginal<{
    default: typeof import("../../data/places.json");
  }>();
  return {
    default: {
      ...data,
      places: data.places.map((place) =>
        place.id === "Q640447"
          ? {
              ...place,
              interests: ["museum", "culture", "sightseeing", "park", "food"],
              admission: {
                status: "known",
                basis: "sourced",
                per: "person",
                amount: { currency: "EUR", minorUnits: 10_000 },
              },
            }
          : place,
      ),
    },
  };
});

it("replaces an over-budget activity with a verified cheaper candidate once, then revalidates", async () => {
  const request = guestTrip({
    schedule: { kind: "duration", startDate: "2027-04-12", days: 1 },
    preferences: {
      interests: ["museum", "culture", "sightseeing", "park", "food"],
      pace: "relaxed",
      preferIndoorsInRain: true,
    },
    budget: {
      limit: { currency: "EUR", minorUnits: 10_000 },
      includedCategories: ["activities"],
    },
  });
  const result = await planGuest(request, {
    getWeather: () => failure("unavailable_data"),
  });
  if (!("state" in result)) throw new Error("Trip not confirmed.");
  expect(result.status).toBe("validated");
  expect(result.state.candidate?.days[0]?.slots[0]?.placeId).toBe("Q820892");
  expect(result.state.budget).toMatchObject({
    status: "within_budget",
    estimatedTotal: { highMinorUnits: 0 },
  });
  expect(result.state.counters.repairs).toBe(1);
  expect(
    result.events.filter(({ step }) => step === "validation"),
  ).toMatchObject([
    { status: "started" },
    { status: "failed", errorCode: "constraint_validation_failed" },
    { status: "started" },
    { status: "succeeded", outcome: "passed" },
  ]);
  expect(result.events).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ step: "correction", outcome: "applied" }),
    ]),
  );
});
