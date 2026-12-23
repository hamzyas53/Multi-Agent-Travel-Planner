import {
  simulatedAgents,
  type SimulatedAgents,
} from "../src/agents/simulated-fixtures";
import type { PlannerTools } from "../src/planner/coordinator";
import { itineraryResponseSchema } from "../src/schemas/planner";
import { addCalendarDays } from "../src/schemas/trip";
import { getCity, searchPlaces } from "../src/tools/catalog";
import { createWeatherTool } from "../src/tools/weather";
import { createFxTool } from "../src/tools/fx";
import type { Scenario } from "./cases";

const now = () => Date.parse("2027-04-12T08:00:00Z");
const forecastDates = Array.from({ length: 16 }, (_, index) =>
  addCalendarDays("2027-04-12", index),
);

export function fixtureTools(scenario: Scenario) {
  const { catalog, weather, fx } = scenario.fixture;
  const requests = { weather: 0, fx: 0 };
  const tools: PlannerTools = {
    searchPlaces: (args) => {
      const result = searchPlaces(args);
      if (!result.ok || catalog === "released") return result;
      return {
        ok: true,
        data:
          catalog === "single_place"
            ? result.data.slice(0, 1)
            : result.data.filter(
                ({ admission }) => admission.status === "unknown",
              ),
      };
    },
    getWeather: createWeatherTool({
      now,
      fetch: async (input) => {
        requests.weather++;
        if (new URL(String(input)).origin !== "https://api.open-meteo.com")
          throw new Error("Unexpected weather route");
        if (weather === "unavailable")
          return new Response(null, {
            status: 503,
            headers: { "Retry-After": "10" },
          });
        if (weather === "invalid_response") return Response.json({ daily: [] });
        const { coordinates, timeZone } = getCity(
          scenario.expected.trip!.cityId,
        );
        return Response.json({
          ...coordinates,
          timezone: timeZone,
          daily_units: {
            time: "iso8601",
            temperature_2m_min: "°C",
            temperature_2m_max: "°C",
            precipitation_probability_max: "%",
          },
          daily: {
            time: forecastDates,
            temperature_2m_min: forecastDates.map(() => 11),
            temperature_2m_max: forecastDates.map(() => 17),
            precipitation_probability_max: forecastDates.map(() =>
              weather === "rain" ? 85 : 10,
            ),
          },
        });
      },
    }),
    getFxRate: createFxTool({
      now,
      fetch: async (input) => {
        requests.fx++;
        const url = new URL(String(input));
        const [, , , base, quote] = url.pathname.split("/");
        if (url.origin !== "https://api.frankfurter.dev")
          throw new Error("Unexpected FX route");
        if (fx === "unavailable") return new Response(null, { status: 404 });
        return Response.json({ base, quote, date: "2027-04-12", rate: 2.5 });
      },
    }),
  };
  return { tools, requests };
}

export function fixtureAgents(
  kind: Scenario["fixture"]["agent"],
): Partial<SimulatedAgents> {
  if (!kind) return {};
  return {
    itinerary(input, signal) {
      const reply = simulatedAgents.itinerary(input, signal);
      if (kind === "fallback")
        return {
          role: "itinerary",
          operation: input.operation,
          proposal: { days: [] },
        };
      if (input.operation === "repair") return reply;
      const parsed = itineraryResponseSchema.parse(reply);
      const slot = parsed.proposal.days[0]?.slots[0];
      if (!slot) throw new Error("The repair case needs a proposed slot.");
      slot.placeId = "Q999999999";
      return parsed;
    },
  };
}
