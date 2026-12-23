import { describe, expect, it } from "vitest";
import cities from "../../data/cities.json";
import places from "../../data/places.json";
import { attractionSchema } from "../../src/schemas/evidence";
import { cityIdSchema } from "../../src/schemas/trip";
import {
  catalogSchema,
  resolveDestination,
  searchPlaces,
} from "../../src/tools/catalog";

const source = {
  kind: "reference" as const,
  name: "Wikidata",
  id: "Q101",
  url: "https://www.wikidata.org/wiki/Q101",
  revision: 10,
  retrievedAt: "2026-05-10T10:00:00Z",
};
const example = {
  id: "Q101",
  cityId: "paris",
  name: "Fixture Park",
  category: "park",
  interests: ["park"],
  setting: "outdoor",
  coordinates: { latitude: 10, longitude: 20 },
  admission: { status: "unknown", reason: "missing_price" },
  visitDuration: { status: "estimated", minutes: 45 },
  source,
};
const catalogFixture = {
  cities: {
    version: 1,
    cities: cityIdSchema.options.map((cityId, index) => {
      const id = `Q${index + 1}`;
      return {
        cityId,
        name: cityId,
        country: "Fixture Nation",
        aliases: [`fixture ${cityId}`],
        coordinates: { latitude: 10, longitude: 20 },
        timeZone: "Europe/Paris",
        localCurrency: "EUR",
        bounds: {
          southwest: { latitude: 9, longitude: 19 },
          northeast: { latitude: 11, longitude: 21 },
          description: "Fixture boundary",
        },
        source: { ...source, id, url: `https://www.wikidata.org/wiki/${id}` },
      };
    }),
  },
  places: { version: 1, places: [example] },
};

describe("catalog quality and resolution", () => {
  it("validates the released records and checks coverage against the shared schema", () => {
    const validated = catalogSchema.parse({ cities, places });
    for (const cityId of cityIdSchema.options) {
      const records = validated.places.places.filter(
        (place) => place.cityId === cityId,
      );
      expect(records.length).toBeGreaterThanOrEqual(20);
      expect(records.length).toBeLessThanOrEqual(30);
      expect(attractionSchema.array().parse(records)).toEqual(records);
      expect(resolveDestination({ query: cityId })).toMatchObject({
        ok: true,
        data: { cityId },
      });
    }
  });

  it.each([
    [" İSTANBUL ", "istanbul"],
    ["Zürich", "zurich"],
    ["Napoli", "naples"],
    ["Αθήνα", "athens"],
    ["Paris,France", "paris"],
    ["Budapest, Hungary", "budapest"],
  ])("resolves %s to %s", (query, cityId) => {
    expect(resolveDestination({ query })).toMatchObject({
      ok: true,
      data: { cityId },
    });
  });

  it.each([
    ["London", "unsupported_destination"],
    ["Paris, Texas", "unsupported_destination"],
    ["Paris, Texas and Athens, Georgia", "unsupported_destination"],
    ["Paris to whom it may concern", "unsupported_destination"],
    ["Athens or Paris", "ambiguous_destination"],
    ["Paris, France / Zurich, Switzerland", "ambiguous_destination"],
    ["Paris, Athens", "ambiguous_destination"],
    [" ", "invalid_input"],
  ])("reports %s explicitly", (query, code) => {
    expect(resolveDestination({ query })).toEqual({
      ok: false,
      error: { code },
    });
  });

  it("rejects duplicate records, invalid locations and missing or invalid provenance", () => {
    expect(catalogSchema.safeParse(catalogFixture).success).toBe(true);
    for (const entries of [
      [example, example],
      [
        example,
        {
          ...example,
          id: "Q1000",
          source: {
            ...source,
            id: "Q1000",
            url: "https://www.wikidata.org/wiki/Q1000",
          },
        },
      ],
      [{ ...example, coordinates: { latitude: 91, longitude: 20 } }],
      [{ ...example, coordinates: { latitude: 12, longitude: 20 } }],
      [{ ...example, cityId: "london" }],
      [{ ...example, source: undefined }],
      [{ ...example, source: { ...source, url: "https://example.com/Q101" } }],
      [{ ...example, source: { ...source, retrievedAt: "recently" } }],
      [
        {
          ...example,
          admission: {
            status: "known",
            amount: { currency: "EUR", minorUnits: 0 },
            basis: "sourced",
            per: "person",
          },
        },
      ],
    ]) {
      expect(
        catalogSchema.safeParse({
          ...catalogFixture,
          places: { version: 1, places: entries },
        }).success,
      ).toBe(false);
    }
  });
});

describe("searchPlaces", () => {
  const search = { cityId: "paris", categories: [], limit: 30 };

  it("filters by category, interest, setting and price and returns admission scope", () => {
    const result = searchPlaces({
      ...search,
      categories: ["museum"],
      interests: ["culture"],
      setting: "indoor",
      priceStatus: "known",
    });
    expect(result).toMatchObject({
      ok: true,
      data: [
        { id: "Q640447", admissionScope: "Permanent collections only" },
        { id: "Q820892", admissionScope: "Permanent collection only" },
      ],
    });
    const parks = searchPlaces({
      ...search,
      categories: ["park"],
      setting: "outdoor",
    });
    expect(
      parks.ok &&
        parks.data.every(
          (place) => place.setting === "outdoor" && place.category === "park",
        ),
    ).toBe(true);
  });

  it("ranks distinct interest matches first, breaks ties by ID and enforces limits", () => {
    const filtered = {
      ...search,
      interests: ["museum", "culture", "culture"],
      limit: 5,
    };
    const result = searchPlaces(filtered);
    if (!result.ok) throw new Error("Expected city results.");
    expect(result.data).toHaveLength(5);
    expect(result.data.every(({ category }) => category === "museum")).toBe(
      true,
    );
    const ids = result.data.map(({ id }) => Number(id.slice(1)));
    expect(ids).toEqual([...ids].sort((a, b) => a - b));
    expect(searchPlaces(filtered)).toEqual(result);
    expect(searchPlaces({ ...search, limit: 31 })).toEqual({
      ok: false,
      error: { code: "invalid_input" },
    });
  });

  it("returns an empty result when filters do not match", () => {
    expect(
      searchPlaces({ ...search, categories: ["museum"], interests: ["food"] }),
    ).toEqual({ ok: true, data: [] });
    expect(searchPlaces({ ...search, priceStatus: "estimate" })).toEqual({
      ok: true,
      data: [],
    });
  });

  it("intersects coordinate filters with the confirmed city", () => {
    const bounds = {
      southwest: { latitude: 48.858, longitude: 2.294 },
      northeast: { latitude: 48.859, longitude: 2.295 },
    };
    expect(searchPlaces({ ...search, bounds })).toMatchObject({
      ok: true,
      data: [{ id: "Q243" }],
    });
    expect(searchPlaces({ ...search, cityId: "budapest", bounds })).toEqual({
      ok: true,
      data: [],
    });
    expect(
      searchPlaces({
        ...search,
        bounds: { southwest: bounds.northeast, northeast: bounds.southwest },
      }),
    ).toEqual({ ok: false, error: { code: "invalid_input" } });
  });
});
