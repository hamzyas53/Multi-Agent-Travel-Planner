import { guestExample } from "../../src/app/guest";
import type { TripRequest } from "../../src/schemas/trip";
import { getCity } from "../../src/tools/catalog";
import { createFxTool } from "../../src/tools/fx";
import { createWeatherTool } from "../../src/tools/weather";

type Structured = Extract<TripRequest, { kind: "structured" }>;
export const fixedClock = () => Date.parse("2027-04-12T08:00:00Z");

export function guestTrip(
  overrides: Partial<Structured["constraints"]> = {},
): Structured {
  return {
    kind: "structured",
    constraints: { ...structuredClone(guestExample.constraints), ...overrides },
  };
}

export function fixtureWeather(
  cityId: Structured["constraints"]["cityId"],
  rain: number,
) {
  const { timeZone, coordinates } = getCity(cityId);
  const fetcher = async () =>
    Response.json({
      ...coordinates,
      timezone: timeZone,
      daily_units: {
        time: "iso8601",
        temperature_2m_min: "°C",
        temperature_2m_max: "°C",
        precipitation_probability_max: "%",
      },
      daily: {
        time: ["2027-04-12", "2027-04-13"],
        temperature_2m_min: [10, 11],
        temperature_2m_max: [15, 16],
        precipitation_probability_max: [rain, 20],
      },
    });
  return createWeatherTool({ now: fixedClock, fetch: fetcher });
}

export function fixtureFx() {
  return createFxTool({
    now: fixedClock,
    fetch: async (url) => {
      const [base, quote] = new URL(String(url)).pathname.split("/").slice(-2);
      return Response.json({ base, quote, date: "2027-04-09", rate: 2 });
    },
  });
}
