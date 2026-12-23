import { describe, expect, it, vi } from "vitest";
import { submitGuest } from "../../src/app/guest";
import { planGuest } from "../../src/planner/guest";
import { failure } from "../../src/schemas/errors";
import {
  monitoringRecordSchema,
  runEventSchema,
  tripStateSchema,
} from "../../src/schemas/run";
import { cityIdSchema, interestSchema } from "../../src/schemas/trip";
import { getCity, searchPlaces } from "../../src/tools/catalog";
import { createWeatherTool } from "../../src/tools/weather";
import {
  fixedClock,
  fixtureFx,
  fixtureWeather,
  guestTrip,
} from "../fixtures/guest";

const localOnly = {
  getWeather: () => failure("unavailable_data"),
  getFxRate: () => failure("unavailable_data"),
};
const budget = guestTrip().constraints.budget;

describe("reproducible guest baseline", () => {
  it("shows how unknown admission prices limit approvable budgets", async () => {
    const approvable = { withAdmissions: 0, withoutAdmissions: 0 };
    for (const cityId of cityIdSchema.options) {
      const currency = getCity(cityId).localCurrency;
      const estimate = {
        currency,
        per: "person" as const,
        lowMinorUnits: 100,
        highMinorUnits: 200,
      };
      for (const days of [1, 2, 3, 7])
        for (const pace of ["relaxed", "balanced", "busy"] as const)
          for (const interest of interestSchema.options)
            for (const key of [
              "withAdmissions",
              "withoutAdmissions",
            ] as const) {
              const { status } = await planGuest(
                guestTrip({
                  cityId,
                  schedule: { kind: "duration", days, startDate: "2027-04-12" },
                  preferences: {
                    interests: [interest],
                    pace,
                    preferIndoorsInRain: true,
                  },
                  budget: {
                    limit: { currency, minorUnits: 1_000_000_000 },
                    includedCategories: [
                      ...(key === "withAdmissions"
                        ? (["activities"] as const)
                        : []),
                      "food",
                      "local_transport",
                    ],
                    dailyFoodEstimate: estimate,
                    dailyLocalTransportEstimate: estimate,
                  },
                }),
                localOnly,
              );
              if (status === "validated") approvable[key]++;
            }
    }
    // Of 360 trips each: seven sourced prices in a 156-place catalog.
    expect(approvable).toEqual({ withAdmissions: 8, withoutAdmissions: 360 });
  }, 30_000);

  it("measures twelve synthetic trips against the released catalog", async () => {
    const scenarios = cityIdSchema.options.map((cityId, index) => {
      const currency = getCity(cityId).localCurrency;
      const pace = (["relaxed", "balanced", "busy"] as const)[index % 3]!;
      return {
        name: `${cityId}-${pace}`,
        request: guestTrip({
          cityId,
          partySize: index + 1,
          schedule: {
            kind: "duration",
            days: index < 3 ? 1 : 7,
            startDate: "2027-04-12",
          },
          preferences: {
            interests: ["park", "museum"],
            pace,
            preferIndoorsInRain: true,
          },
          budget: {
            limit: { currency, minorUnits: 100_000 },
            includedCategories: ["food", "local_transport"],
            dailyFoodEstimate: {
              currency,
              per: "person",
              lowMinorUnits: 500,
              highMinorUnits: 600,
            },
            dailyLocalTransportEstimate: {
              currency,
              per: "party",
              lowMinorUnits: 100,
              highMinorUnits: 200,
            },
          },
        }),
        tools: { ...localOnly, getWeather: fixtureWeather(cityId, 80) },
        expected: "validated",
      };
    });
    const base = guestTrip();
    const baseCases = [
      ...scenarios,
      {
        name: "offline-paris",
        request: base,
        tools: localOnly,
        expected: "validated",
      },
      {
        name: "tight-limit",
        request: guestTrip({
          budget: { ...budget, limit: { currency: "EUR", minorUnits: 1 } },
        }),
        tools: localOnly,
        expected: "partial",
      },
      {
        name: "range-crosses-limit",
        request: guestTrip({
          budget: { ...budget, limit: { currency: "EUR", minorUnits: 10_000 } },
        }),
        tools: localOnly,
        expected: "partial",
      },
      {
        name: "unavailable-fx",
        request: guestTrip({
          budget: { ...budget, limit: { currency: "GBP", minorUnits: 20_000 } },
        }),
        tools: localOnly,
        expected: "partial",
      },
      {
        name: "empty-search",
        request: base,
        tools: { ...localOnly, searchPlaces: () => ({ ok: true, data: [] }) },
        expected: "partial",
      },
      {
        name: "needs-start-date",
        request: guestTrip({ schedule: { kind: "duration", days: 4 } }),
        tools: localOnly,
        expected: "clarification",
      },
    ];
    const measured = [];
    await planGuest(base, localOnly);
    for (const { name, request, tools, expected } of baseCases) {
      const started = performance.now();
      const result = await planGuest(request, tools);
      const durationMs = Number((performance.now() - started).toFixed(2));
      expect(result.status, name).toBe(expected);
      const state = "state" in result ? result.state : undefined;
      if (state) {
        expect(tripStateSchema.safeParse(state).success, name).toBe(true);
        expect(state.validation?.status, name).toBe(
          name === "tight-limit" ? "failed" : "passed",
        );
        expect(state.candidate?.days.length).toBe(
          request.constraints.schedule.kind === "duration"
            ? request.constraints.schedule.days
            : 2,
        );
        expect(state.counters.toolExecutions).toBeLessThanOrEqual(6);
        expect(state.counters.repairs).toBeLessThanOrEqual(1);
      }
      measured.push({
        name,
        status: result.status,
        validation: state?.validation?.status ?? "n/a",
        slots: state?.candidate?.days.flatMap(({ slots }) => slots).length ?? 0,
        budget: state?.budget?.status ?? "n/a",
        tools: result.summary.counters.toolExecutions,
        repairs: result.summary.counters.repairs,
        durationMs,
      });
    }
    console.log("GUEST_BASELINE", JSON.stringify(measured));
    expect(await submitGuest("{", false)).toMatchObject({ status: "invalid" });
    const planned = await submitGuest(JSON.stringify(base), false);
    if (!("state" in planned))
      throw new Error("The offline example did not plan.");
    const names = new Map(
      planned.state.evidence.places.map(({ id, name }) => [id, name]),
    );
    console.log(
      "GUEST_EXAMPLE",
      JSON.stringify({
        itinerary: planned.state.candidate?.days.map(({ date, slots }) => ({
          date,
          slots: slots.map(
            ({ placeId, alternativePlaceId, startTime, endTime }) => ({
              placeId,
              name: names.get(placeId),
              alternative: alternativePlaceId && names.get(alternativePlaceId),
              startTime,
              endTime,
            }),
          ),
        })),
        budget: planned.state.budget,
        issues: planned.state.validation?.issues.map(({ code }) => code),
        trace: planned.events.map(({ step, status, tool, ...event }) => ({
          step,
          status,
          tool,
          ...("outcome" in event && { outcome: event.outcome }),
        })),
      }),
    );
  });
});

describe("guest tools and failure handling", () => {
  it.each(cityIdSchema.options)(
    "fills one-day and seven-day schedules for %s",
    async (cityId) => {
      const currency = getCity(cityId).localCurrency;
      for (const days of [1, 7]) {
        const result = await planGuest(
          guestTrip({
            cityId,
            partySize: 6,
            schedule: { kind: "duration", days, startDate: "2027-04-12" },
            preferences: {
              interests: ["sightseeing", "culture"],
              pace: "busy",
              preferIndoorsInRain: true,
            },
            budget: {
              limit: { currency, minorUnits: 100_000 },
              includedCategories: ["food"],
              dailyFoodEstimate: {
                currency,
                per: "person",
                lowMinorUnits: 100,
                highMinorUnits: 200,
              },
            },
          }),
          localOnly,
        );
        if (!("state" in result)) throw new Error("Trip not confirmed.");
        const slots =
          result.state.candidate?.days.flatMap((day) => day.slots) ?? [];
        expect(result.status).toBe("validated");
        expect(slots).toHaveLength(3 * days);
        expect(new Set(slots.map(({ placeId }) => placeId)).size).toBe(
          slots.length,
        );
        expect(result.state.budget).toMatchObject({
          status: "within_budget",
          estimatedTotal: {
            currency,
            lowMinorUnits: 600 * days,
            highMinorUnits: 1200 * days,
          },
        });
      }
    },
  );

  it("reuses normalized provider fixtures, selects indoors on rain, and skips identity FX", async () => {
    const getFxRate = vi.fn(fixtureFx());
    const getWeather = vi.fn(fixtureWeather("paris", 90));
    const result = await planGuest(guestTrip(), { getFxRate, getWeather });
    if (!("state" in result)) throw new Error("Trip not confirmed.");
    const { state } = result;
    const primary = state.candidate?.days[0]?.slots[0]?.placeId;
    expect(
      state.evidence.places.find(({ id }) => id === primary)?.setting,
    ).toBe("indoor");
    expect(state.evidence.weather?.days[0]).toMatchObject({
      status: "available",
      precipitationProbabilityPercent: 90,
      forecastAsOf: "2027-04-12T08:00:00.000Z",
    });
    expect(getWeather).toHaveBeenCalledTimes(1);
    expect(getFxRate).not.toHaveBeenCalled();
    const next = await planGuest(guestTrip(), { getFxRate, getWeather });
    if (!("state" in next)) throw new Error("Second trip not confirmed.");
    expect(next.state.candidate).toEqual(state.candidate);
  });

  it("converts up to three required currencies, once each, and counts party/day estimates", async () => {
    const getFxRate = vi.fn(fixtureFx());
    const getWeather = vi.fn(localOnly.getWeather);
    const result = await planGuest(
      guestTrip({
        budget: {
          ...budget,
          limit: { currency: "INR", minorUnits: 200_000 },
          includedCategories: [
            "activities",
            "food",
            "local_transport",
            "lodging",
            "flights",
          ],
          lodgingEstimate: { currency: "CHF", minorUnits: 2500 },
          flightEstimate: { currency: "GBP", minorUnits: 9000 },
        },
      }),
      { getWeather, getFxRate },
    );
    if (!("state" in result)) throw new Error("Trip not confirmed.");
    expect(result.state.budget).toMatchObject({
      status: "within_budget",
      estimatedTotal: {
        currency: "INR",
        lowMinorUnits: 38_200,
        highMinorUnits: 48_600,
      },
    });
    expect(getFxRate.mock.calls.map(([args]) => args)).toEqual([
      { base: "CHF", quote: "INR" },
      { base: "EUR", quote: "INR" },
      { base: "GBP", quote: "INR" },
    ]);
    expect(result.state.counters).toMatchObject({
      toolExecutions: 6,
      agentAttempts: 0,
      repairs: 0,
    });
    expect(getWeather).not.toHaveBeenCalled();
    expect(
      result.events.filter(
        ({ tool, status }) =>
          tool === "calculate_budget" && status === "started",
      ),
    ).toHaveLength(1);
  });

  it("retains incomplete budgets for missing costs and stale or malformed FX", async () => {
    const request = guestTrip({
      budget: {
        ...budget,
        limit: { currency: "GBP", minorUnits: 300_000 },
        includedCategories: [...budget.includedCategories, "flights"],
      },
    });
    const staleFx = await fixtureFx()({ base: "EUR", quote: "GBP" });
    if (!staleFx.ok || staleFx.data.status === "unavailable")
      throw new Error("Invalid FX fixture.");
    for (const getFxRate of [
      () => ({ ok: true, data: { ...staleFx.data, status: "stale" } }),
      () => ({ ok: true, data: { ...staleFx.data, rate: "NaN" } }),
      () => ({ ok: true, data: { ...staleFx.data, quote: "USD" } }),
    ]) {
      const result = await planGuest(request, { ...localOnly, getFxRate });
      if (!("state" in result)) throw new Error("Trip not confirmed.");
      expect(result.status).toBe("partial");
      expect(result.state.budget).toMatchObject({
        status: "incomplete",
        missingCategories: ["food", "local_transport", "flights"],
      });
      expect(result.state.validation?.issues.map(({ code }) => code)).toEqual(
        expect.arrayContaining(["missing_cost", "missing_fx"]),
      );
    }
  });

  it("keeps an over-budget draft when the cheaper pass cannot establish an affordable replacement", async () => {
    const result = await planGuest(
      guestTrip({
        cityId: "athens",
        schedule: { kind: "duration", startDate: "2027-04-12", days: 1 },
        budget: {
          limit: { currency: "EUR", minorUnits: 500 },
          includedCategories: ["activities"],
        },
      }),
      {
        ...localOnly,
        searchPlaces: () =>
          searchPlaces({
            cityId: "athens",
            categories: ["museum"],
            priceStatus: "known",
            limit: 1,
          }),
      },
    );
    if (!("state" in result)) throw new Error("Trip not confirmed.");
    expect(result.status).toBe("partial");
    expect(result.state.budget?.status).toBe("over_budget");
    expect(result.state.candidate?.days[0]?.slots[0]?.placeId).toBe("Q421084");
    expect(result.state.counters.repairs).toBe(1);
    expect(result.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ step: "correction", outcome: "unresolved" }),
      ]),
    );
  });

  it("returns an explicit partial schedule for empty, sparse or counterfeit catalog results", async () => {
    const found = searchPlaces({ cityId: "paris", categories: [], limit: 1 });
    if (!found.ok) throw new Error("Catalog test fixture invalid.");
    const bogus = { ...found.data[0]!, id: "Q1234567890" };
    for (const [data, expected, slots] of [
      [[], "succeeded", 0],
      [found.data, "succeeded", 1],
      [[bogus], "failed", 0],
    ] as const) {
      const result = await planGuest(guestTrip(), {
        ...localOnly,
        searchPlaces: () => ({ ok: true, data }),
      });
      if (!("state" in result)) throw new Error("Trip not confirmed.");
      expect(result.status).toBe("partial");
      expect(
        result.events.find(
          ({ tool, status }) =>
            tool === "search_places" && status !== "started",
        )?.status,
      ).toBe(expected);
      expect(
        result.state.candidate?.days.flatMap((day) => day.slots),
      ).toHaveLength(slots);
      expect(result.state.budget?.status).toBe("incomplete");
    }
  });

  it("finishes after a timed-out network attempt, with serializable anonymous events", async () => {
    const fetcher = vi.fn<typeof fetch>(() => new Promise(() => {}));
    const getWeather = createWeatherTool({
      now: fixedClock,
      fetch: fetcher,
      timeoutMs: 5,
    });
    const result = await planGuest(guestTrip(), { ...localOnly, getWeather });
    if (!("state" in result)) throw new Error("Trip not confirmed.");
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(result.status).toBe("validated");
    expect(result.state.evidence.weather).toMatchObject({
      providerFailure: "timeout",
      days: [{ status: "unavailable" }, { status: "unavailable" }],
    });
    const payload = JSON.parse(
      JSON.stringify({ events: result.events, summary: result.summary }),
    );
    expect(monitoringRecordSchema.safeParse(payload.summary).success).toBe(
      true,
    );
    expect(runEventSchema.array().safeParse(payload.events).success).toBe(true);
    expect(
      result.events.filter(
        ({ step, status }) => step === "tool" && status === "started",
      ),
    ).toHaveLength(3);
    expect(result.events).toEqual(
      expect.arrayContaining([expect.objectContaining({ step: "fallback" })]),
    );
    expect(JSON.stringify(payload)).not.toMatch(
      /paris|partySize|2027-04-12|minorUnits|raw/i,
    );
  });

  it("does not fetch an out-of-range forecast; rejects malformed or mismatched coverage", async () => {
    const fetcher = vi.fn<typeof fetch>();
    const getWeather = createWeatherTool({ now: fixedClock, fetch: fetcher });
    const request = guestTrip({
      schedule: { kind: "duration", startDate: "2027-05-20", days: 1 },
    });
    const future = await planGuest(request, { ...localOnly, getWeather });
    if (!("state" in future)) throw new Error("Trip not confirmed.");
    expect(future.state.evidence.weather?.days).toEqual([
      { date: "2027-05-20", status: "unavailable", reason: "outside_coverage" },
    ]);
    expect(fetcher).not.toHaveBeenCalled();
    const malformed = await planGuest(request, {
      ...localOnly,
      getWeather: () => ({ ok: true, data: { cityId: "athens", days: [] } }),
    });
    if (!("state" in malformed)) throw new Error("Trip not confirmed.");
    expect(malformed.state.evidence.weather).toMatchObject({
      providerFailure: "invalid_response",
    });
    expect(malformed.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          tool: "get_weather",
          status: "failed",
          errorCode: "invalid_response",
        }),
      ]),
    );
  });
});
