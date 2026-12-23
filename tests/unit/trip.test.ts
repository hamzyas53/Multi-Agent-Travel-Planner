import { describe, expect, it } from "vitest";
import { sampleTrip } from "../../src/agents/fixtures";
import {
  cityIdSchema,
  confirmedTripSchema,
  currencySchema,
  dayCountSchema,
  moneySchema,
  partySizeSchema,
  tripDatesSchema,
  tripRequestSchema,
} from "../../src/schemas/trip";
import { confirmedTrip } from "../fixtures/trip";

describe("trip scope", () => {
  it("accepts the exact supported city and currency IDs", () => {
    expect(cityIdSchema.options).toEqual([
      "istanbul",
      "budapest",
      "naples",
      "athens",
      "zurich",
      "paris",
    ]);
    expect(currencySchema.options).toEqual([
      "INR",
      "USD",
      "EUR",
      "GBP",
      "CHF",
      "TRY",
      "HUF",
    ]);
    expect(cityIdSchema.safeParse("london").success).toBe(false);
    expect(currencySchema.safeParse("JPY").success).toBe(false);
  });

  it("accepts structured dates, a proposed duration, and a request for clarification", () => {
    expect(tripRequestSchema.parse(sampleTrip)).toEqual(sampleTrip);
    expect(
      tripRequestSchema.safeParse({
        ...sampleTrip,
        constraints: {
          ...sampleTrip.constraints,
          schedule: { kind: "duration", days: 7 },
        },
      }).success,
    ).toBe(true);
    expect(
      tripRequestSchema.parse({ kind: "text", text: "  An Athens trip  " }),
    ).toEqual({
      kind: "text",
      text: "An Athens trip",
    });
    expect(
      tripRequestSchema.safeParse({ kind: "text", text: "  " }).success,
    ).toBe(false);
  });

  it("requires a budget and one city for confirmed constraints", () => {
    expect(confirmedTripSchema.parse(confirmedTrip)).toEqual(confirmedTrip);
    expect(
      confirmedTripSchema.safeParse({ ...confirmedTrip, budget: undefined })
        .success,
    ).toBe(false);
    expect(
      confirmedTripSchema.safeParse({
        ...confirmedTrip,
        cityId: ["athens", "paris"],
      }).success,
    ).toBe(false);
    expect(
      confirmedTripSchema.safeParse({
        ...confirmedTrip,
        budget: {
          ...confirmedTrip.budget,
          includedCategories: ["food", "food"],
        },
      }).success,
    ).toBe(false);
  });

  it.each([
    ["2024-02-29", "2024-02-29", true],
    ["2027-03-26", "2027-04-01", true],
    ["2027-02-29", "2027-03-01", false],
    ["2027-04-31", "2027-05-01", false],
    ["2027-04-12T00:00:00Z", "2027-04-12", false],
    ["2027-04-13", "2027-04-12", false],
    ["2027-04-12", "2027-04-19", false],
  ])("validates local dates %s through %s", (startDate, endDate, valid) => {
    expect(tripDatesSchema.safeParse({ startDate, endDate }).success).toBe(
      valid,
    );
  });

  it.each([0, -1, 1.5, "3"])(
    "rejects invalid day counts and party sizes (%s)",
    (value) => {
      expect(dayCountSchema.safeParse(value).success).toBe(false);
      expect(partySizeSchema.safeParse(value).success).toBe(false);
    },
  );

  it("accepts the distinct duration and party-size limits", () => {
    expect(dayCountSchema.parse(7)).toBe(7);
    expect(dayCountSchema.safeParse(8).success).toBe(false);
    expect(partySizeSchema.parse(6)).toBe(6);
    expect(partySizeSchema.safeParse(7).success).toBe(false);
  });
});

describe("money", () => {
  it("accepts zero as a known minor-unit amount", () => {
    expect(moneySchema.parse({ currency: "EUR", minorUnits: 0 })).toEqual({
      currency: "EUR",
      minorUnits: 0,
    });
  });

  it.each([-1, 1.25, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, "100", null])(
    "rejects invalid minor-unit amounts (%s)",
    (minorUnits) => {
      expect(
        moneySchema.safeParse({ currency: "INR", minorUnits }).success,
      ).toBe(false);
    },
  );
});
