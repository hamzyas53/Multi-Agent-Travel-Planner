import { z } from "zod";
import { failure } from "../schemas/errors";
import {
  coordinatesSchema,
  forecastHorizonDays as forecastDays,
  isForecastDate,
  weatherEvidenceSchema,
} from "../schemas/evidence";
import { getWeather as operation, getWeatherResult } from "../schemas/tools";
import { calendarDateSchema, tripDays } from "../schemas/trip";
import { getCity } from "./catalog";
import {
  createPublicDataRequest,
  dateAt,
  hourMs,
  type PublicDataOptions,
} from "./public-data";

const freshMs = hourMs;
const staleMs = 6 * hourMs;
const dailyFields = {
  temperature_2m_min: z.array(z.number().nullable()).max(forecastDays),
  temperature_2m_max: z.array(z.number().nullable()).max(forecastDays),
  precipitation_probability_max: z
    .array(z.int().min(0).max(100).nullable())
    .max(forecastDays),
};

const responseSchema = coordinatesSchema
  .strip()
  .extend({
    timezone: z.string().min(1).max(80),
    daily_units: z.object({
      time: z.literal("iso8601"),
      temperature_2m_min: z.literal("°C"),
      temperature_2m_max: z.literal("°C"),
      precipitation_probability_max: z.literal("%"),
    }),
    daily: z.object({
      time: z.array(calendarDateSchema).min(1).max(forecastDays),
      ...dailyFields,
    }),
  })
  .refine(({ daily }) => {
    const {
      time,
      temperature_2m_min: low,
      temperature_2m_max: high,
      precipitation_probability_max: rain,
    } = daily;
    return (
      low.length === time.length &&
      high.length === time.length &&
      rain.length === time.length &&
      time.every((date, index) => {
        const minimum = low[index];
        const maximum = high[index];
        return (
          (index === 0 || time[index - 1]! < date) &&
          (minimum == null || maximum == null || minimum <= maximum)
        );
      })
    );
  });

type Snapshot = {
  receivedAt: number;
  daily: z.infer<typeof responseSchema>["daily"];
};
type WeatherDay = z.infer<typeof weatherEvidenceSchema>["days"][number];
type WeatherEvidence = z.infer<typeof weatherEvidenceSchema>;
type FetchOutcome =
  | { snapshot: Snapshot }
  | { providerFailure?: WeatherEvidence["providerFailure"] };

export function createWeatherTool(options: PublicDataOptions = {}) {
  const now = options.now ?? Date.now;
  const request = createPublicDataRequest(options);
  const cache = new Map<string, Snapshot>();
  const pending = new Map<string, Promise<FetchOutcome>>();

  async function refresh(
    city: ReturnType<typeof getCity>,
  ): Promise<FetchOutcome> {
    const url = new URL("https://api.open-meteo.com/v1/forecast");
    url.search = new URLSearchParams({
      latitude: String(city.coordinates.latitude),
      longitude: String(city.coordinates.longitude),
      timezone: city.timeZone,
      forecast_days: String(forecastDays),
      daily: Object.keys(dailyFields).join(","),
      temperature_unit: "celsius",
    }).toString();

    const response = await request(url, true);
    if (!response.ok) {
      return response.code === "no_data"
        ? {}
        : { providerFailure: response.code };
    }
    const validated = responseSchema.safeParse(response.data);
    if (
      !validated.success ||
      validated.data.timezone !== city.timeZone ||
      Math.abs(validated.data.latitude - city.coordinates.latitude) > 1 ||
      Math.abs(validated.data.longitude - city.coordinates.longitude) > 1
    ) {
      return { providerFailure: "invalid_response" };
    }
    const snapshot = { receivedAt: now(), daily: validated.data.daily };
    cache.set(city.cityId, snapshot);
    return { snapshot };
  }

  return async function getWeather(input: unknown) {
    const parsed = operation.shape.args.safeParse(input);
    if (!parsed.success) return failure("invalid_input");
    const { cityId, coordinates, dates } = parsed.data;
    const city = getCity(cityId);
    if (
      coordinates &&
      (coordinates.latitude !== city.coordinates.latitude ||
        coordinates.longitude !== city.coordinates.longitude)
    )
      return failure("invalid_input");

    const startedAt = now();
    const today = dateAt(startedAt, city.timeZone);
    const requestedDays = tripDays(dates);
    const inHorizon = (date: string) => isForecastDate(today, date);

    let snapshot: Snapshot | undefined;
    let status: "available" | "stale" = "available";
    let providerFailure: WeatherEvidence["providerFailure"];
    if (requestedDays.some(inHorizon)) {
      const previous = cache.get(cityId);
      const age = previous ? startedAt - previous.receivedAt : Infinity;
      const sameLocalDay =
        previous && dateAt(previous.receivedAt, city.timeZone) === today;
      if (previous && sameLocalDay && age >= 0 && age < freshMs) {
        snapshot = previous;
      } else {
        let flight = pending.get(cityId);
        if (!flight) {
          flight = refresh(city).finally(() => pending.delete(cityId));
          pending.set(cityId, flight);
        }
        const outcome = await flight;
        if ("snapshot" in outcome) {
          snapshot = outcome.snapshot;
        } else {
          providerFailure = outcome.providerFailure;
          if (
            previous &&
            age >= 0 &&
            age <= staleMs &&
            providerFailure &&
            providerFailure !== "invalid_response"
          ) {
            snapshot = previous;
            status = "stale";
          }
        }
      }
    }

    const days = requestedDays.map((date): WeatherDay => {
      if (!inHorizon(date))
        return { date, status: "unavailable", reason: "outside_coverage" };
      if (!snapshot)
        return {
          date,
          status: "unavailable",
          reason: providerFailure ? "source_unavailable" : "no_data",
        };
      const { daily, receivedAt } = snapshot;
      const index = daily.time.indexOf(date);
      const lowCelsius = daily.temperature_2m_min[index];
      const highCelsius = daily.temperature_2m_max[index];
      const precipitationProbabilityPercent =
        daily.precipitation_probability_max[index];
      if (
        lowCelsius == null ||
        highCelsius == null ||
        precipitationProbabilityPercent == null
      ) {
        return {
          date,
          status: "unavailable",
          reason: providerFailure ? "source_unavailable" : "no_data",
        };
      }
      const retrievedAt = new Date(receivedAt).toISOString();
      return {
        date,
        status,
        lowCelsius,
        highCelsius,
        precipitationProbabilityPercent,
        forecastAsOf: retrievedAt,
        source: {
          kind: "reference",
          id: "open-meteo",
          name: "Open-Meteo",
          url: "https://open-meteo.com/",
          retrievedAt,
        },
      };
    });
    return getWeatherResult.parse({
      ok: true,
      data: {
        cityId,
        requestedDates: dates,
        days,
        ...(providerFailure && { providerFailure }),
      },
    });
  };
}

export const getWeather = createWeatherTool();

export function offlineWeather(input: unknown) {
  const parsed = operation.shape.args.safeParse(input);
  if (!parsed.success) return failure("invalid_input");
  const { cityId, dates } = parsed.data;
  const today = dateAt(Date.now(), getCity(cityId).timeZone);
  return getWeatherResult.parse({
    ok: true,
    data: {
      cityId,
      requestedDates: dates,
      days: tripDays(dates).map((date) => ({
        date,
        status: "unavailable",
        reason: isForecastDate(today, date)
          ? "source_unavailable"
          : "outside_coverage",
      })),
    },
  });
}
