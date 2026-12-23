import { describe, expect, it, vi } from "vitest";
import { processTripInput } from "../../src/planner/input";
import { collectEvidence } from "../../src/planner/coordinator";
import { correctItinerary } from "../../src/planner/correction";
import { buildItinerary, rankPlaces } from "../../src/planner/itinerary";
import { validateItinerary } from "../../src/planner/validate";
import { getCity } from "../../src/tools/catalog";
import { guestTrip } from "../fixtures/guest";

async function example() {
  const processed = processTripInput(guestTrip());
  if (processed.status !== "confirmed")
    throw new Error("Invalid fixture trip.");
  const { confirmedTrip: trip, destination } = processed;
  const evidence = await collectEvidence(trip, destination, {
    getWeather: () => null,
  });
  const draft = buildItinerary(trip, evidence, destination.coordinates);
  return { trip, evidence, draft };
}

describe("deterministic trip inputs", () => {
  it("normalizes city aliases, distinct interests and duration across a local DST transition", () => {
    const sample = guestTrip();
    const request = {
      ...sample,
      constraints: {
        ...sample.constraints,
        cityId: "  ZÜRICH ",
        schedule: { kind: "duration", startDate: "2027-03-27", days: 3 },
        preferences: {
          ...sample.constraints.preferences,
          interests: ["park", "park"],
          setting: "outdoor",
        },
        budget: {
          ...sample.constraints.budget,
          dailyFoodEstimate: undefined,
          dailyLocalTransportEstimate: undefined,
        },
      },
    };
    expect(processTripInput(request)).toMatchObject({
      status: "confirmed",
      destination: { timeZone: "Europe/Zurich" },
      confirmedTrip: {
        cityId: "zurich",
        dates: { startDate: "2027-03-27", endDate: "2027-03-29" },
        preferences: { interests: ["park"], setting: "outdoor" },
      },
    });
  });

  it.each([
    ["cityId", "London", "cityId"],
    ["cityId", "Paris and Athens", "cityId"],
    ["partySize", undefined, "partySize"],
    ["partySize", 0, "partySize"],
    ["partySize", 7, "partySize"],
    ["preferences", undefined, "preferences"],
    ["budget", undefined, "budget"],
    ["schedule", { kind: "duration", days: 1 }, "dates"],
    ["schedule", { kind: "duration", days: 0 }, "dates"],
    ["schedule", { kind: "duration", days: 8 }, "dates"],
    [
      "schedule",
      { kind: "duration", days: 2, startDate: "9999-12-31" },
      "dates",
    ],
    [
      "schedule",
      {
        kind: "dates",
        dates: { startDate: "2027-02-29", endDate: "2027-03-02" },
      },
      "dates",
    ],
    [
      "schedule",
      {
        kind: "dates",
        dates: { startDate: "2027-04-10", endDate: "2027-04-09" },
      },
      "dates",
    ],
    [
      "schedule",
      { kind: "duration", days: 2, dates: { startDate: "2027-04-10" } },
      "dates",
    ],
  ])("asks for clarification when %s is %j", (key, value, field) => {
    const request = guestTrip();
    expect(
      processTripInput({
        ...request,
        constraints: { ...request.constraints, [key]: value },
      }),
    ).toMatchObject({
      status: "clarification",
      clarification: { fields: expect.arrayContaining([field]) },
    });
  });

  it("asks about contradictory and invalid budget inputs", () => {
    const request = guestTrip();
    for (const extra of [
      { includedCategories: ["activities"] },
      { flightEstimate: { currency: "USD", minorUnits: 500 } },
      { limit: { currency: "JPY", minorUnits: 1 } },
      {
        dailyFoodEstimate: {
          currency: "USD",
          per: "person",
          lowMinorUnits: 1,
          highMinorUnits: 2,
        },
      },
    ]) {
      expect(
        processTripInput({
          ...request,
          constraints: {
            ...request.constraints,
            budget: { ...request.constraints.budget, ...extra },
          },
        }),
      ).toMatchObject({
        status: "clarification",
        clarification: { fields: ["budget"] },
      });
    }
    expect(
      processTripInput({ kind: "text", text: "A Paris trip" }).status,
    ).toBe("clarification");
  });
});

describe("ranking and independent validation", () => {
  it("uses interest, setting, visit duration, weather and numeric ID ties", async () => {
    const { trip, evidence } = await example();
    const [base] = evidence.places;
    const { coordinates: anchor } = getCity("paris");
    const outdoor = {
      ...base!,
      id: "Q2",
      category: "park" as const,
      interests: ["park"] as ["park"],
      setting: "outdoor" as const,
      coordinates: anchor,
    };
    const indoor = { ...outdoor, id: "Q3", setting: "indoor" as const };
    const wanted = {
      ...trip,
      preferences: {
        ...trip.preferences,
        interests: ["park" as const],
        setting: "outdoor" as const,
      },
    };
    const weather = {
      date: trip.dates.startDate,
      status: "available" as const,
      precipitationProbabilityPercent: 90,
      lowCelsius: 9,
      highCelsius: 14,
      forecastAsOf: base!.source.retrievedAt,
      source: base!.source,
    };
    expect(rankPlaces([indoor, outdoor], wanted, { anchor })[0]?.id).toBe("Q2");
    expect(
      rankPlaces([outdoor, indoor], wanted, { anchor, weather })[0]?.id,
    ).toBe("Q3");
    expect(
      rankPlaces([outdoor, indoor], wanted, {
        anchor,
        weather: { ...weather, status: "stale" },
      })[0]?.id,
    ).toBe("Q2");
    const irrelevant = {
      ...outdoor,
      id: "Q1",
      category: "food" as const,
      interests: ["food" as const],
    };
    expect(
      rankPlaces([irrelevant, outdoor, { ...outdoor, id: "Q10" }], wanted, {
        anchor,
      }).map(({ id }) => id),
    ).toEqual(["Q2", "Q10", "Q1"]);
    expect(rankPlaces([], trip, { anchor })).toEqual([]);
  });

  it("accepts consistent drafts and recomputes admission, party costs and ranges", async () => {
    const { trip, evidence, draft } = await example();
    expect(
      buildItinerary(trip, evidence, getCity("paris").coordinates),
    ).toEqual(draft);
    const { budget, validation } = validateItinerary(draft, trip, evidence);
    expect(validation.status).toBe("passed");
    expect(budget).toMatchObject({
      status: "within_budget",
      estimatedTotal: {
        currency: "EUR",
        lowMinorUnits: 7600,
        highMinorUnits: 12800,
      },
    });
    expect(
      validateItinerary(draft, trip, evidence, budget).validation.status,
    ).toBe("passed");
    const forged = {
      ...budget,
      estimatedTotal: { currency: "EUR", lowMinorUnits: 0, highMinorUnits: 0 },
    };
    expect(validateItinerary(draft, trip, evidence, forged)).toMatchObject({
      budget,
      validation: {
        status: "failed",
        issues: expect.arrayContaining([
          expect.objectContaining({ code: "budget_mismatch" }),
        ]),
      },
    });
  });

  it("rejects fabricated and unretrieved IDs, cross-city data, and altered source records", async () => {
    const { trip, evidence, draft } = await example();
    const codes = (draft: unknown, data: unknown = evidence) =>
      validateItinerary(draft, trip, data).validation.issues.map(
        ({ code }) => code,
      );
    draft.days[0]!.slots[0]!.placeId = "invented";
    expect(codes(draft)).toContain("unsupported_place");
    draft.days[0]!.slots[0]!.placeId = "Q421084";
    expect(codes(draft)).toContain("unsupported_place");
    draft.days[0]!.slots[0]!.placeId = "Q820892";
    expect(codes(draft, { ...evidence, places: [] })).toContain(
      "unsupported_place",
    );
    expect(
      codes(draft, {
        ...evidence,
        places: [{ ...evidence.places[0]!, cityId: "athens" }],
      }),
    ).toContain("invalid_evidence");
    expect(
      codes(draft, {
        ...evidence,
        places: [
          {
            ...evidence.places[0]!,
            source: {
              ...evidence.places[0]!.source,
              url: "https://example.com/",
            },
          },
        ],
      }),
    ).toContain("invalid_evidence");
    expect(codes({ ...draft, cityId: "athens" })).toContain(
      "destination_mismatch",
    );
  });

  it("rejects invalid dates, window conflicts, short slots, duplicates and unsupported monetary representations", async () => {
    const { trip, evidence, draft } = await example();
    const codes = () =>
      validateItinerary(draft, trip, evidence).validation.issues.map(
        ({ code }) => code,
      );
    draft.days[1]!.date = draft.days[0]!.date;
    expect(codes()).toContain("outside_trip_dates");
    draft.days[1]!.date = "2027-04-13";
    const slot = draft.days[0]!.slots[0]!;
    draft.days[0]!.slots.push({
      ...slot,
      alternativePlaceId: undefined,
      startTime: "10:15",
      endTime: "10:30",
    });
    expect(codes()).toEqual(
      expect.arrayContaining([
        "overlapping_slots",
        "invalid_time_slot",
        "duplicate_activity",
        "invalid_visit_duration",
      ]),
    );
    draft.days[0]!.slots.pop();
    slot.cost = {
      status: "known",
      per: "party",
      basis: "fixture",
      amount: { currency: "INR", minorUnits: 1 },
    };
    expect(codes()).toContain("cost_mismatch");
    slot.cost.amount.minorUnits = -1;
    expect(codes()).toContain("invalid_schema");
  });

  it("rebuilds one repairable draft and preserves the failure when revalidation fails", async () => {
    const { trip, evidence, draft } = await example();
    draft.days[0]!.slots.push({ ...draft.days[0]!.slots[0]! });
    const checked = validateItinerary(draft, trip, evidence);
    const revalidate = vi.fn(validateItinerary);
    expect(correctItinerary(checked, trip, evidence, revalidate)).toMatchObject(
      {
        status: "applied",
        checked: { validation: { status: "passed" } },
      },
    );
    expect(revalidate).toHaveBeenCalledTimes(1);
    const invalidEvidence = {
      ...evidence,
      fx: [
        {
          base: "EUR" as const,
          quote: "INR" as const,
          status: "unavailable" as const,
          reason: "no_data" as const,
        },
      ],
    };
    expect(correctItinerary(checked, trip, invalidEvidence)).toMatchObject({
      status: "unresolved",
      validation: { status: "failed" },
    });
  });

  it("treats the Acropolis parent and its catalog components as one visit", async () => {
    const request = guestTrip();
    const processed = processTripInput(
      guestTrip({
        cityId: "athens",
        budget: {
          limit: { currency: "EUR", minorUnits: 200_000 },
          includedCategories: ["food"],
          dailyFoodEstimate: request.constraints.budget.dailyFoodEstimate,
        },
      }),
    );
    if (processed.status !== "confirmed")
      throw new Error("Invalid fixture trip.");
    const trip = processed.confirmedTrip;
    const evidence = await collectEvidence(trip, processed.destination, {
      getWeather: () => null,
    });
    const draft = buildItinerary(
      trip,
      evidence,
      processed.destination.coordinates,
    );
    for (const [index, id] of ["Q10288", "Q131013"].entries()) {
      draft.days[index]!.slots[0] = {
        placeId: id,
        startTime: "10:00",
        endTime: "11:30",
        cost: evidence.places.find(({ id: placeId }) => placeId === id)!
          .admission,
      };
    }
    expect(validateItinerary(draft, trip, evidence).validation).toMatchObject({
      status: "failed",
      issues: expect.arrayContaining([
        expect.objectContaining({
          code: "duplicate_activity",
          placeId: "Q131013",
        }),
      ]),
    });
  });
});
