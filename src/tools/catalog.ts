import { z } from "zod";
import cities from "../../data/cities.json";
import places from "../../data/places.json";
import { failure } from "../schemas/errors";
import {
  attractionSchema,
  coordinateBoundsSchema,
  coordinatesSchema,
  referenceSourceSchema,
} from "../schemas/evidence";
import {
  destinationSchema,
  resolveDestination as resolveOperation,
  resolveDestinationResult,
  searchPlaces as searchOperation,
  searchPlacesResult,
} from "../schemas/tools";
import { cityIdSchema, interestSchema } from "../schemas/trip";

function normalize(name: string) {
  return name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ")
    .replace(/\s*,\s*/g, ", ");
}

const source = referenceSourceSchema
  .extend({
    id: z.string().regex(/^Q[1-9][0-9]{0,14}$/),
    revision: z.int().positive(),
  })
  .refine(({ id, url }) => url === `https://www.wikidata.org/wiki/${id}`);

const cityBoundsSchema = coordinateBoundsSchema.safeExtend({
  description: z.string().trim().min(1).max(240),
});

function contains(
  bounds: z.infer<typeof coordinateBoundsSchema>,
  point: z.infer<typeof coordinatesSchema>,
) {
  const { southwest, northeast } = bounds;
  return (
    point.latitude >= southwest.latitude &&
    point.latitude <= northeast.latitude &&
    point.longitude >= southwest.longitude &&
    point.longitude <= northeast.longitude
  );
}

const citySchema = destinationSchema
  .extend({
    name: z.string().trim().min(1).max(80),
    country: z.string().trim().min(1).max(80),
    aliases: z.array(z.string().trim().min(1).max(80)).min(1).max(16),
    bounds: cityBoundsSchema,
    source,
  })
  .refine(({ bounds, coordinates }) => contains(bounds, coordinates), {
    path: ["coordinates"],
  })
  .refine(
    ({ timeZone }) => {
      try {
        new Intl.DateTimeFormat("en", { timeZone });
        return true;
      } catch {
        return false;
      }
    },
    { path: ["timeZone"] },
  );

const catalogPlace = attractionSchema
  .extend({
    source,
    interests: z
      .array(interestSchema)
      .min(1)
      .max(interestSchema.options.length),
    visitDuration: attractionSchema.shape.visitDuration.unwrap(),
  })
  .refine(
    ({ id, source, category, interests }) =>
      id === source.id &&
      interests.includes(category) &&
      new Set(interests).size === interests.length,
  )
  .refine(
    ({ admission, admissionSource, admissionScope }) =>
      admission.status === "known"
        ? admission.basis === "sourced" &&
          admissionSource !== undefined &&
          admissionScope !== undefined
        : admissionSource === undefined && admissionScope === undefined,
    { path: ["admission"] },
  );

export const catalogSchema = z
  .strictObject({
    cities: z.strictObject({
      version: z.literal(1),
      cities: z.array(citySchema).length(cityIdSchema.options.length),
    }),
    places: z.strictObject({
      version: z.literal(1),
      places: z.array(catalogPlace).max(180),
    }),
  })
  .superRefine(({ cities, places }, context) => {
    const cityById = new Map(cities.cities.map((city) => [city.cityId, city]));
    if (
      cityById.size !== cityIdSchema.options.length ||
      new Set(cities.cities.map((city) => city.source.id)).size !==
        cities.cities.length
    ) {
      context.addIssue({
        code: "custom",
        path: ["cities"],
        message: "Expected six distinct supported cities.",
      });
    }

    const ids = new Set<string>();
    const names = new Set<string>();
    for (const [index, place] of places.places.entries()) {
      const path = ["places", "places", index];
      const key = `${place.cityId}:${normalize(place.name)}`;
      const city = cityById.get(place.cityId);
      if (ids.has(place.id) || names.has(key)) {
        context.addIssue({
          code: "custom",
          path,
          message: "Duplicate attraction.",
        });
      }
      if (!city || !contains(city.bounds, place.coordinates)) {
        context.addIssue({
          code: "custom",
          path,
          message: "Attraction is outside its supported city coverage.",
        });
      }
      if (city && place.admission.status !== "unknown") {
        const currency =
          place.admission.status === "known"
            ? place.admission.amount.currency
            : place.admission.currency;
        if (currency !== city.localCurrency) {
          context.addIssue({
            code: "custom",
            path: [...path, "admission"],
            message: "Catalog admission must use city currency.",
          });
        }
      }
      ids.add(place.id);
      names.add(key);
    }
  });

const catalog = catalogSchema.parse({ cities, places });
const placeById = new Map(
  catalog.places.places.map((place) => [place.id, place]),
);
type CityId = z.infer<typeof cityIdSchema>;
const cityById = new Map(
  catalog.cities.cities.map((city) => [city.cityId, city]),
);

export function getCity(cityId: CityId) {
  return structuredClone(cityById.get(cityId)!);
}

export function matchesCatalogPlace(place: z.infer<typeof attractionSchema>) {
  const canonical = placeById.get(place.id);
  return (
    canonical !== undefined &&
    JSON.stringify(attractionSchema.parse(canonical)) === JSON.stringify(place)
  );
}

export function getCatalogPlace(id: string) {
  const place = placeById.get(id);
  return place && attractionSchema.parse(place);
}

const aliases = new Map<string, Set<CityId>>();
for (const city of cityById.values()) {
  for (const name of [city.cityId, city.name, ...city.aliases]) {
    const key = normalize(name);
    const candidates = aliases.get(key) ?? new Set();
    candidates.add(city.cityId);
    aliases.set(key, candidates);
  }
}

export function resolveDestination(input: unknown) {
  const parsed = resolveOperation.shape.args.safeParse(input);
  if (!parsed.success) return failure("invalid_input");

  const query = normalize(parsed.data.query);
  const matches = aliases.get(query);
  if (matches?.size === 1) {
    const cityId = [...matches][0]!;
    const { timeZone, coordinates, localCurrency } = getCity(cityId);
    return resolveDestinationResult.parse({
      ok: true,
      data: { cityId, timeZone, coordinates, localCurrency },
    });
  }

  const listedMatches = new Set(
    query.split(/\s+(?:and|or)\s+|[;/&]/).flatMap((part) => {
      const fullMatch = aliases.get(normalize(part));
      if (fullMatch) return [...fullMatch];
      const parts = part.split(",").map((name) => aliases.get(normalize(name)));
      return parts.every((match) => match !== undefined)
        ? parts.flatMap((match) => [...match!])
        : [];
    }),
  );
  return failure(
    (matches?.size ?? 0) > 1 || listedMatches.size > 1
      ? "ambiguous_destination"
      : "unsupported_destination",
  );
}

export function searchPlaces(input: unknown) {
  const parsed = searchOperation.shape.args.safeParse(input);
  if (!parsed.success) return failure("invalid_input");

  const {
    cityId,
    categories,
    preferredCategories = [],
    interests = [],
    setting,
    priceStatus,
    bounds,
    limit,
  } = parsed.data;
  const wanted = new Set(interests);
  const ranked = catalog.places.places
    .filter(
      (place) =>
        place.cityId === cityId &&
        (categories.length === 0 || categories.includes(place.category)) &&
        (!bounds || contains(bounds, place.coordinates)) &&
        (!setting || place.setting === setting) &&
        (!priceStatus ||
          (priceStatus === "available"
            ? place.admission.status !== "unknown"
            : place.admission.status === priceStatus)),
    )
    .map((place) => ({
      place,
      score: place.interests.filter((interest) => wanted.has(interest)).length,
    }))
    .filter(({ score }) => wanted.size === 0 || score > 0)
    .sort(
      (a, b) =>
        Number(preferredCategories.includes(b.place.category)) -
          Number(preferredCategories.includes(a.place.category)) ||
        b.score - a.score ||
        Number(a.place.id.slice(1)) - Number(b.place.id.slice(1)),
    )
    .slice(0, limit)
    .map(({ place }) => place);
  return searchPlacesResult.parse({ ok: true, data: ranked });
}
