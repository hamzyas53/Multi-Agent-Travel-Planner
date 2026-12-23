import { describe, expect, it } from "vitest";
import {
  attractionSchema,
  costSchema,
  fxEvidenceSchema,
  sourceSchema,
  weatherEvidenceSchema,
} from "../../src/schemas/evidence";
import {
  completedToolSchema,
  toolOperationSchema,
} from "../../src/schemas/tools";
import { source, timestamp, unknownCost } from "../fixtures/trip";

const dates = { startDate: "2027-04-12", endDate: "2027-04-13" };
const weatherResponse = {
  cityId: "athens",
  requestedDates: dates,
  days: [
    {
      date: dates.startDate,
      status: "stale",
      lowCelsius: 9,
      highCelsius: 18,
      precipitationProbabilityPercent: 30,
      forecastAsOf: timestamp,
      source,
    },
    { date: dates.endDate, status: "unavailable", reason: "outside_coverage" },
  ],
};
const fx = {
  base: "INR",
  quote: "EUR",
  status: "available",
  rate: "0.0105",
  asOf: "2027-04-01",
  source,
};
const place = {
  id: "synthetic-museum",
  cityId: "athens",
  name: "Synthetic museum",
  category: "museum",
  setting: "indoor",
  coordinates: { latitude: 37.98, longitude: 23.73 },
  admission: unknownCost,
  source,
};

describe("evidence", () => {
  it("keeps unknown prices distinct from known zero cost and estimate ranges", () => {
    expect(costSchema.parse(unknownCost)).toEqual(unknownCost);
    expect(
      costSchema.safeParse({
        ...unknownCost,
        amount: { currency: "EUR", minorUnits: 0 },
      }).success,
    ).toBe(false);
    const estimate = {
      status: "estimate",
      currency: "EUR",
      lowMinorUnits: 100,
      highMinorUnits: 300,
      per: "party",
    };
    expect(costSchema.safeParse(estimate).success).toBe(true);
    expect(
      costSchema.safeParse({ ...estimate, highMinorUnits: 50 }).success,
    ).toBe(false);
  });

  it("requires valid place coordinates and safe source links", () => {
    expect(attractionSchema.parse(place)).toEqual(place);
    expect(
      attractionSchema.safeParse({
        ...place,
        coordinates: { latitude: 91, longitude: 0 },
      }).success,
    ).toBe(false);
    expect(
      sourceSchema.safeParse({
        ...source,
        kind: "reference",
        url: "javascript:alert(1)",
      }).success,
    ).toBe(false);
    expect(
      sourceSchema.safeParse({
        ...source,
        kind: "reference",
        url: "https://fixture-user@example.com/",
      }).success,
    ).toBe(false);
    expect(
      sourceSchema.safeParse({
        ...source,
        kind: "reference",
        url: "https://example.com/fixture",
      }).success,
    ).toBe(true);
  });

  it("represents stale and unavailable forecast days with full requested-date coverage", () => {
    expect(weatherEvidenceSchema.parse(weatherResponse)).toEqual(
      weatherResponse,
    );
    expect(
      weatherEvidenceSchema.safeParse({
        ...weatherResponse,
        days: weatherResponse.days.slice(0, 1),
      }).success,
    ).toBe(false);
    expect(
      weatherEvidenceSchema.safeParse({
        ...weatherResponse,
        days: [...weatherResponse.days].reverse(),
      }).success,
    ).toBe(false);
    expect(
      weatherEvidenceSchema.safeParse({
        ...weatherResponse,
        days: [
          { ...weatherResponse.days[0], highCelsius: -30 },
          weatherResponse.days[1],
        ],
      }).success,
    ).toBe(false);
  });

  it("validates exact FX evidence without fabricating rates when unavailable", () => {
    expect(fxEvidenceSchema.parse(fx)).toEqual(fx);
    const missing = {
      base: "INR",
      quote: "EUR",
      status: "unavailable",
      reason: "source_unavailable",
    };
    expect(fxEvidenceSchema.parse(missing)).toEqual(missing);
    expect(fxEvidenceSchema.safeParse({ ...missing, rate: "1" }).success).toBe(
      false,
    );
    expect(
      fxEvidenceSchema.safeParse({ ...fx, quote: "INR", rate: "1.0" }).success,
    ).toBe(true);
    expect(fxEvidenceSchema.safeParse({ ...fx, quote: "INR" }).success).toBe(
      false,
    );
  });

  it.each(["0", "-0.1", "1e-3", 0.1, "0.0000000000001"])(
    "rejects out-of-contract rates (%s)",
    (rate) => {
      expect(fxEvidenceSchema.safeParse({ ...fx, rate }).success).toBe(false);
    },
  );
});

describe("tool contracts", () => {
  const operation = {
    name: "search_places",
    args: { cityId: "athens", limit: 30, categories: ["museum"] },
  };

  it("validates allowlisted operations and correlates arguments and results", () => {
    expect(toolOperationSchema.parse(operation)).toEqual(operation);
    expect(
      toolOperationSchema.safeParse({
        ...operation,
        args: { ...operation.args, limit: 31 },
      }).success,
    ).toBe(false);
    expect(
      toolOperationSchema.safeParse({ name: "fetch_url", args: {} }).success,
    ).toBe(false);
    expect(
      completedToolSchema.safeParse({
        ...operation,
        result: { ok: true, data: [place] },
      }).success,
    ).toBe(true);
    expect(
      completedToolSchema.safeParse({
        ...operation,
        result: { ok: true, data: fx },
      }).success,
    ).toBe(false);
    expect(
      completedToolSchema.safeParse({
        ...operation,
        result: { ok: false, error: { code: "unavailable_data" } },
      }).success,
    ).toBe(true);
  });
});
