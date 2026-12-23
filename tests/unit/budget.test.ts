import { describe, expect, it } from "vitest";
import { calculateBudget } from "../../src/tools/budget";
import { confirmedTrip, timestamp } from "../fixtures/trip";

const dates = confirmedTrip.dates;
const cost = (minorUnits: number, currency = "INR", per = "party") => ({
  status: "known",
  basis: "fixture",
  amount: { currency, minorUnits },
  per,
});
const range = (
  lowMinorUnits: number,
  highMinorUnits: number,
  currency = "INR",
  per = "party",
) => ({
  status: "estimate",
  currency,
  lowMinorUnits,
  highMinorUnits,
  per,
});
const confirmed = {
  ...confirmedTrip,
  partySize: 3,
  budget: {
    limit: { currency: "INR", minorUnits: 3000 },
    includedCategories: ["activities"],
  },
};
const knownRate = {
  base: "EUR",
  quote: "INR",
  status: "available",
  rate: "10.25",
  asOf: timestamp.slice(0, 10),
  source: {
    kind: "fixture",
    id: "fx-fixture",
    name: "FX fixture",
    retrievedAt: timestamp,
  },
};
const draft = (activityCost: unknown) => ({
  cityId: confirmedTrip.cityId,
  explanation: "Synthetic budget test.",
  days: [
    {
      date: dates.startDate,
      slots: [
        {
          placeId: "fixture-park",
          startTime: "11:00",
          endTime: "12:00",
          cost: activityCost,
        },
      ],
    },
  ],
});
const args = { constraints: confirmed, draft: draft(cost(250)), rates: [] };

describe("calculateBudget", () => {
  it("accounts for all categories, quantity, currencies and estimation ranges", () => {
    const constraints = {
      ...confirmed,
      budget: {
        ...confirmed.budget,
        includedCategories: [
          "activities",
          "food",
          "local_transport",
          "lodging",
          "flights",
        ],
        lodgingEstimate: { currency: "INR", minorUnits: 400 },
        flightEstimate: { currency: "EUR", minorUnits: 20 },
      },
    };
    expect(
      calculateBudget({
        constraints,
        draft: draft(range(20, 30, "EUR", "person")),
        rates: [knownRate],
        foodCosts: [range(100, 250, "INR", "person")],
        localTransportCosts: [cost(150)],
      }),
    ).toMatchObject({
      ok: true,
      data: {
        status: "within_budget",
        estimatedTotal: rangeMatch(1670, 2428),
        remaining: rangeMatch(572, 1330),
        overage: rangeMatch(0, 0),
        breakdown: [
          { category: "activities", estimate: rangeMatch(615, 923) },
          { category: "food", estimate: rangeMatch(300, 750) },
          { category: "local_transport", estimate: rangeMatch(150, 150) },
          { category: "lodging", estimate: rangeMatch(400, 400) },
          { category: "flights", estimate: rangeMatch(205, 205) },
        ],
      },
    });
  });

  it("rounds half up once per line after multiplying the party", () => {
    for (const [rate, total] of [
      ["0.166666666666", 0],
      ["0.5", 2],
      ["0.166666666667", 1],
    ] as const) {
      expect(
        calculateBudget({
          ...args,
          rates: [{ ...knownRate, rate }],
          draft: draft(cost(1, "EUR", "person")),
        }),
      ).toMatchObject({
        ok: true,
        data: { estimatedTotal: rangeMatch(total, total) },
      });
    }
  });

  it("reports certain and possible overages, including the exact limit", () => {
    for (const [low, high, status, remaining, overage] of [
      [3000, 3000, "within_budget", [0, 0], [0, 0]],
      [3050, 3100, "over_budget", [0, 0], [50, 100]],
      [2950, 3100, "uncertain", [0, 50], [0, 100]],
    ] as const) {
      expect(
        calculateBudget({ ...args, draft: draft(range(low, high)) }),
      ).toMatchObject({
        ok: true,
        data: {
          status,
          remaining: rangeMatch(remaining[0], remaining[1]),
          overage: rangeMatch(overage[0], overage[1]),
        },
      });
    }
  });

  it("omits excluded categories and recognizes a sourced zero without FX", () => {
    expect(
      calculateBudget({
        ...args,
        draft: draft(cost(0, "EUR")),
        foodCosts: [{ status: "unknown", reason: "missing_price" }],
      }),
    ).toMatchObject({
      ok: true,
      data: {
        status: "within_budget",
        estimatedTotal: rangeMatch(0, 0),
        breakdown: [{ category: "activities", estimate: rangeMatch(0, 0) }],
      },
    });
  });

  it("returns only a known subtotal when a price, category or directed fresh rate is missing", () => {
    const constraints = {
      ...confirmed,
      budget: {
        ...confirmed.budget,
        includedCategories: ["activities", "food", "lodging", "flights"],
        lodgingEstimate: { currency: "INR", minorUnits: 400 },
      },
    };
    const originalCost = range(10, 20, "EUR", "person");
    const result = calculateBudget({
      ...args,
      constraints,
      rates: [{ ...knownRate, status: "stale" }],
      draft: draft(originalCost),
      foodCosts: [
        range(100, 300),
        { status: "unknown", reason: "missing_price" },
      ],
    });
    expect(result).toMatchObject({
      ok: true,
      data: {
        status: "incomplete",
        knownSubtotal: { currency: "INR", minorUnits: 500 },
        knownSubtotalRange: rangeMatch(500, 700),
        missingCategories: ["activities", "food", "flights"],
        missingCosts: [
          {
            category: "activities",
            entryIndex: 0,
            reason: "missing_fx",
            originalCost,
          },
          { category: "food", entryIndex: 1, reason: "missing_price" },
          { category: "flights", reason: "missing_cost" },
        ],
      },
    });
    expect(result.ok && "estimatedTotal" in result.data).toBe(false);
  });

  it.each([
    [{ ...knownRate, base: "INR", quote: "EUR" }],
    [{ ...knownRate, asOf: "2000-01-01" }],
    [{ ...knownRate, asOf: "2099-01-01" }],
    [{ base: "EUR", quote: "INR", status: "unavailable", reason: "no_data" }],
  ])("does not apply unusable or inverse snapshots", (rate) => {
    expect(
      calculateBudget({ ...args, draft: draft(cost(5, "EUR")), rates: [rate] }),
    ).toMatchObject({
      ok: true,
      data: { status: "incomplete", missingCategories: ["activities"] },
    });
  });

  it("rejects invalid input, inconsistent city/dates, duplicate rates and overflows", () => {
    const differentCity = { ...draft(cost(1)), cityId: "paris" };
    const invalidDate = draft(cost(1));
    invalidDate.days[0]!.date = "2040-01-01";
    const safe = Number.MAX_SAFE_INTEGER;
    const scenarios = [
      { ...args, draft: differentCity },
      { ...args, draft: invalidDate },
      { ...args, rates: [knownRate, knownRate] },
      { ...args, draft: draft(cost(1, "XXX")) },
      { ...args, draft: draft(range(2, 1)) },
      { ...args, draft: draft(cost(safe, "EUR")), rates: [knownRate] },
      { ...args, draft: draft(cost(safe, "INR", "person")) },
      {
        ...args,
        draft: draft(cost(safe)),
        foodCosts: [cost(1)],
        constraints: {
          ...confirmed,
          budget: {
            ...confirmed.budget,
            includedCategories: ["activities", "food"],
          },
        },
      },
      ...[-1, NaN, Infinity, 0.5, safe + 1].map((value) => ({
        ...args,
        draft: draft(cost(value)),
      })),
    ];
    for (const scenario of scenarios) {
      expect(calculateBudget(scenario)).toEqual({
        ok: false,
        error: { code: "invalid_input" },
      });
    }
  });
});

function rangeMatch(lowMinorUnits: number, highMinorUnits: number) {
  return { currency: "INR", lowMinorUnits, highMinorUnits };
}
