import type { z } from "zod";
import { failure } from "../schemas/errors";
import { publicDataFailureSchema } from "../schemas/evidence";
import {
  type completedToolSchema,
  dataOperationSchema,
  type destinationSchema,
  type searchPlaces as searchOperation,
  type getWeather as weatherOperation,
  type getFxRate as fxOperation,
  searchPlacesResult,
  getWeatherResult,
  getFxRateResult,
  maxPlaceResults,
  maxToolExecutions,
} from "../schemas/tools";
import { tripDays } from "../schemas/trip";
import { matchesCatalogPlace, searchPlaces } from "../tools/catalog";
import { getWeather } from "../tools/weather";
import { getFxRate } from "../tools/fx";
import {
  matchesFx,
  matchesWeather,
  requiredFxBases,
  type Evidence,
  type Trip,
} from "./evidence";
import { waitFor } from "./wait";

type CompletedTool = z.infer<typeof completedToolSchema>;
export type DataOperation = z.infer<typeof dataOperationSchema>;
export type Destination = z.infer<typeof destinationSchema>;
export type DataResult = Extract<
  CompletedTool,
  { name: DataOperation["name"] }
>;

export interface PlannerTools {
  searchPlaces?: (
    args: z.infer<typeof searchOperation.shape.args>,
    signal?: AbortSignal,
  ) => unknown;
  getWeather?: (
    args: z.infer<typeof weatherOperation.shape.args>,
    signal?: AbortSignal,
  ) => unknown;
  getFxRate?: (
    args: z.infer<typeof fxOperation.shape.args>,
    signal?: AbortSignal,
  ) => unknown;
}

async function call<T extends z.ZodType>(
  schema: T,
  invoke: (signal: AbortSignal) => unknown,
  signal?: AbortSignal,
) {
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), 7000);
  const combined = signal
    ? AbortSignal.any([signal, deadline.signal])
    : deadline.signal;
  try {
    const parsed = schema.safeParse(
      await waitFor(() => invoke(combined), combined),
    );
    return parsed.success ? parsed.data : failure("invalid_response");
  } catch {
    return failure(
      signal?.aborted
        ? "cancelled"
        : deadline.signal.aborted
          ? "timeout"
          : "unavailable_data",
    );
  } finally {
    clearTimeout(timer);
  }
}

export function placeSearch(
  trip: Trip,
): Extract<DataOperation, { name: "search_places" }> {
  return {
    name: "search_places",
    args: {
      cityId: trip.cityId,
      categories: [],
      preferredCategories: trip.preferences.interests,
      limit: maxPlaceResults,
    },
  };
}

/** Fixed dispatch with the same result and provenance checks for both modes. */
export async function executeDataOperation(
  operation: DataOperation,
  trip: Trip,
  destination: Destination,
  tools: PlannerTools,
  signal?: AbortSignal,
): Promise<DataResult> {
  const parsed = dataOperationSchema.parse(operation);
  switch (parsed.name) {
    case "search_places": {
      let result = await call(
        searchPlacesResult,
        (signal) => (tools.searchPlaces ?? searchPlaces)(parsed.args, signal),
        signal,
      );
      if (
        result.ok &&
        (result.data.some(
          (place) =>
            place.cityId !== trip.cityId || !matchesCatalogPlace(place),
        ) ||
          new Set(result.data.map(({ id }) => id)).size !== result.data.length)
      )
        result = failure("invalid_response");
      return { ...parsed, result };
    }
    case "get_weather": {
      let result = await call(
        getWeatherResult,
        (signal) => (tools.getWeather ?? getWeather)(parsed.args, signal),
        signal,
      );
      if (result.ok && !matchesWeather(result.data, trip, destination.timeZone))
        result = failure("invalid_response");
      return { ...parsed, result };
    }
    case "get_fx_rate": {
      const { base, quote } = parsed.args;
      let result = await call(
        getFxRateResult,
        (signal) => (tools.getFxRate ?? getFxRate)(parsed.args, signal),
        signal,
      );
      if (result.ok && !matchesFx(result.data, base, quote))
        result = failure("invalid_response");
      return { ...parsed, result };
    }
  }
}

export function withEvidence(
  evidence: Evidence,
  completed: DataResult,
): Evidence {
  switch (completed.name) {
    case "search_places":
      return {
        ...evidence,
        places: completed.result.ok ? completed.result.data : [],
      };
    case "get_weather": {
      const { cityId, dates } = completed.args;
      if (completed.result.ok)
        return { ...evidence, weather: completed.result.data };
      const providerFailure = publicDataFailureSchema.safeParse(
        completed.result.error.code,
      );
      return {
        ...evidence,
        weather: {
          cityId,
          requestedDates: dates,
          ...(providerFailure.success && {
            providerFailure: providerFailure.data,
          }),
          days: tripDays(dates).map((date) => ({
            date,
            status: "unavailable",
            reason: "source_unavailable",
          })),
        },
      };
    }
    case "get_fx_rate":
      return {
        ...evidence,
        fx: [
          ...evidence.fx,
          completed.result.ok
            ? completed.result.data
            : {
                ...completed.args,
                status: "unavailable",
                reason: "source_unavailable",
              },
        ],
      };
  }
}

export function dataOutcome(completed: DataResult) {
  if (!completed.result.ok) return completed.result.error;
  switch (completed.name) {
    case "search_places":
      return {
        outcome: completed.result.data.length ? "available" : "empty",
      } as const;
    case "get_weather": {
      const { providerFailure, days } = completed.result.data;
      if (
        providerFailure &&
        days.every(({ status }) => status === "unavailable")
      )
        return { code: providerFailure };
      return {
        outcome: days.every(({ status }) => status === "available")
          ? "available"
          : "incomplete",
      } as const;
    }
    case "get_fx_rate":
      return {
        outcome:
          completed.result.data.status === "available"
            ? "available"
            : "incomplete",
      } as const;
  }
}

/** Bounded acquisition. The catalog search keeps complementary options in the same result. */
export async function collectEvidence(
  trip: Trip,
  destination: Destination,
  tools: PlannerTools = {},
  start: (
    operation: DataOperation,
  ) => (completed: CompletedTool) => void = () => () => {},
  signal?: AbortSignal,
): Promise<Evidence> {
  let evidence: Evidence = { places: [], weather: null, fx: [] };
  async function execute(operation: DataOperation) {
    signal?.throwIfAborted();
    const finish = start(operation);
    const completed = await executeDataOperation(
      operation,
      trip,
      destination,
      tools,
      signal,
    );
    evidence = withEvidence(evidence, completed);
    finish(completed);
    signal?.throwIfAborted();
  }

  await execute(placeSearch(trip));
  // Reserve destination resolution, catalog search and the first budget calculation.
  const bases = requiredFxBases(trip, evidence.places).slice(
    0,
    maxToolExecutions - 3,
  );
  if (evidence.places.length && bases.length < maxToolExecutions - 3)
    await execute({
      name: "get_weather",
      args: {
        cityId: trip.cityId,
        dates: trip.dates,
        coordinates: destination.coordinates,
      },
    });
  for (const base of bases)
    await execute({
      name: "get_fx_rate",
      args: { base, quote: trip.budget.limit.currency },
    });
  return evidence;
}
