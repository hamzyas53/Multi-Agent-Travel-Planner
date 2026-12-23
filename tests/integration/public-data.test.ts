import { describe, expect, it, vi } from "vitest";
import { createFxTool } from "../../src/tools/fx";
import { createWeatherTool } from "../../src/tools/weather";

const hour = 3_600_000;
const now = Date.parse("2026-05-10T22:30:00Z");
const dates = { startDate: "2026-05-11", endDate: "2026-05-12" };
const weatherInput = { cityId: "paris", dates };
const fxInput = { base: "CHF", quote: "INR" };
const weather = {
  latitude: 48.86,
  longitude: 2.35,
  timezone: "Europe/Paris",
  daily_units: {
    time: "iso8601",
    temperature_2m_min: "°C",
    temperature_2m_max: "°C",
    precipitation_probability_max: "%",
  },
  daily: {
    time: ["2026-05-11", "2026-05-12"],
    temperature_2m_min: [10.5, 11],
    temperature_2m_max: [19, 21],
    precipitation_probability_max: [30, 40],
  },
};
const fx = { ...fxInput, date: "2026-05-08", rate: 100.25 };
const response = (status: number, headers?: HeadersInit) =>
  new Response(null, { status, headers });

describe("Open-Meteo weather adapter with offline responses", () => {
  it("coalesces requests and normalizes destination-local days, units and source timestamps", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockImplementation(async () => Response.json(weather));
    const getWeather = createWeatherTool({ fetch, now: () => now });
    const [result, concurrent] = await Promise.all([
      getWeather(weatherInput),
      getWeather(weatherInput),
    ]);
    expect(concurrent).toEqual(result);
    expect(result).toMatchObject({
      ok: true,
      data: {
        requestedDates: dates,
        days: [
          {
            date: "2026-05-11",
            status: "available",
            lowCelsius: 10.5,
            highCelsius: 19,
            precipitationProbabilityPercent: 30,
            forecastAsOf: "2026-05-10T22:30:00.000Z",
            source: { id: "open-meteo", url: "https://open-meteo.com/" },
          },
          { date: "2026-05-12", status: "available" },
        ],
      },
    });
    const [url, options] = fetch.mock.calls[0]!;
    expect(new URL(String(url)).searchParams.get("timezone")).toBe(
      "Europe/Paris",
    );
    expect(new URL(String(url)).searchParams.get("forecast_days")).toBe("16");
    expect(options).toMatchObject({ redirect: "error", credentials: "omit" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("rejects mismatched coordinates and omits requests for past and out-of-horizon dates", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const getWeather = createWeatherTool({ fetch, now: () => now });
    expect(
      await getWeather({
        ...weatherInput,
        coordinates: { latitude: 10, longitude: 20 },
      }),
    ).toEqual({
      ok: false,
      error: { code: "invalid_input" },
    });
    for (const date of ["2026-05-10", "2026-05-27"]) {
      const dates = { startDate: date, endDate: date };
      expect(await getWeather({ ...weatherInput, dates })).toMatchObject({
        ok: true,
        data: {
          days: [{ date, status: "unavailable", reason: "outside_coverage" }],
        },
      });
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("preserves separate coverage for past, returned, null and missing days", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      Response.json({
        ...weather,
        daily: { ...weather.daily, precipitation_probability_max: [0, null] },
      }),
    );
    const getWeather = createWeatherTool({ fetch, now: () => now });
    const result = await getWeather({
      ...weatherInput,
      dates: { startDate: "2026-05-10", endDate: "2026-05-13" },
    });
    expect(result).toMatchObject({
      ok: true,
      data: {
        days: [
          {
            date: "2026-05-10",
            status: "unavailable",
            reason: "outside_coverage",
          },
          {
            date: "2026-05-11",
            status: "available",
            precipitationProbabilityPercent: 0,
          },
          { date: "2026-05-12", status: "unavailable", reason: "no_data" },
          { date: "2026-05-13", status: "unavailable", reason: "no_data" },
        ],
      },
    });
  });

  it("uses fresh cache and preserves original timestamps on bounded stale fallback", async () => {
    let time = now;
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json(weather))
      .mockImplementation(async () => response(503));
    const getWeather = createWeatherTool({ fetch, now: () => time });
    const original = await getWeather(weatherInput);
    time += hour - 1;
    expect(await getWeather(weatherInput)).toEqual(original);
    expect(fetch).toHaveBeenCalledTimes(1);
    time += 1;
    expect(await getWeather(weatherInput)).toMatchObject({
      ok: true,
      data: {
        providerFailure: "unavailable_data",
        days: [
          { status: "stale", forecastAsOf: "2026-05-10T22:30:00.000Z" },
          { status: "stale", forecastAsOf: "2026-05-10T22:30:00.000Z" },
        ],
      },
    });
    expect(fetch).toHaveBeenCalledTimes(3);
    time += 6 * hour;
    expect(await getWeather(weatherInput)).toMatchObject({
      ok: true,
      data: {
        providerFailure: "unavailable_data",
        days: [
          { status: "unavailable", reason: "source_unavailable" },
          { status: "unavailable", reason: "source_unavailable" },
        ],
      },
    });
  });

  it("times out unresponsive requests after at most one retry", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockImplementation(() => new Promise(() => {}));
    const getWeather = createWeatherTool({
      fetch,
      now: () => now,
      timeoutMs: 5,
    });
    expect(await getWeather(weatherInput)).toMatchObject({
      ok: true,
      data: {
        providerFailure: "timeout",
        days: [{ status: "unavailable" }, { status: "unavailable" }],
      },
    });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(
      fetch.mock.calls.every(([, options]) => options?.signal?.aborted),
    ).toBe(true);
  });

  it.each([
    { ...weather, timezone: "UTC" },
    { ...weather, daily: { ...weather.daily, temperature_2m_max: [5, 5] } },
    {
      ...weather,
      daily: { ...weather.daily, time: ["2026-05-11", "2026-05-11"] },
    },
    { ...weather, daily: { ...weather.daily, temperature_2m_min: [10] } },
    {
      ...weather,
      daily_units: { ...weather.daily_units, temperature_2m_min: "°F" },
    },
    {
      ...weather,
      daily: { ...weather.daily, precipitation_probability_max: [101, 10] },
    },
  ])("rejects a malformed forecast without retrying", async (fixture) => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(Response.json(fixture));
    const getWeather = createWeatherTool({ fetch, now: () => now });
    expect(await getWeather(weatherInput)).toMatchObject({
      ok: true,
      data: {
        providerFailure: "invalid_response",
        days: [{ status: "unavailable" }, { status: "unavailable" }],
      },
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("honors Retry-After before another call and bounds the response body", async () => {
    let time = now;
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(response(429, { "Retry-After": "120" }))
      .mockResolvedValueOnce(new Response(JSON.stringify("x".repeat(17_000))));
    const getWeather = createWeatherTool({ fetch, now: () => time });
    expect(await getWeather(weatherInput)).toMatchObject({
      ok: true,
      data: { providerFailure: "rate_limited" },
    });
    time += 119_000;
    expect(await getWeather(weatherInput)).toMatchObject({
      ok: true,
      data: { providerFailure: "rate_limited" },
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    time += 1000;
    expect(await getWeather(weatherInput)).toMatchObject({
      ok: true,
      data: { providerFailure: "invalid_response" },
    });
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe("Frankfurter v2 adapter with offline responses", () => {
  it("returns a directed decimal snapshot and caches by pair", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(Response.json(fx));
    const getFxRate = createFxTool({ fetch, now: () => now });
    const [result, concurrent] = await Promise.all([
      getFxRate(fxInput),
      getFxRate(fxInput),
    ]);
    expect(concurrent).toEqual(result);
    expect(await getFxRate(fxInput)).toEqual(result);
    expect(result).toMatchObject({
      ok: true,
      data: {
        ...fxInput,
        status: "available",
        rate: "100.25",
        asOf: "2026-05-08",
        source: { id: "frankfurter", url: "https://frankfurter.dev/" },
      },
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(String(fetch.mock.calls[0]?.[0])).toBe(
      "https://api.frankfurter.dev/v2/rate/CHF/INR",
    );
  });

  it("derives identity and rejects unsupported currencies without networking", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const getFxRate = createFxTool({ fetch, now: () => now });
    expect(await getFxRate({ base: "HUF", quote: "HUF" })).toMatchObject({
      ok: true,
      data: {
        status: "available",
        rate: "1",
        asOf: "2026-05-10",
        source: { kind: "derived" },
      },
    });
    expect(await getFxRate({ base: "JPY", quote: "INR" })).toEqual({
      ok: false,
      error: { code: "invalid_input" },
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("treats missing rates and old reference dates as distinct results", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(response(404))
      .mockResolvedValueOnce(Response.json({ ...fx, date: "2026-05-01" }));
    const getFxRate = createFxTool({ fetch, now: () => now });
    expect(await getFxRate(fxInput)).toMatchObject({
      ok: true,
      data: { status: "unavailable", reason: "no_data" },
    });
    expect(await getFxRate(fxInput)).toMatchObject({
      ok: true,
      data: { status: "stale", rate: "100.25" },
    });
  });

  it("returns bounded stale cache on a transient failure and drops expired evidence", async () => {
    let time = now;
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json(fx))
      .mockRejectedValue(new TypeError("synthetic network error"));
    const getFxRate = createFxTool({ fetch, now: () => time });
    await getFxRate(fxInput);
    time += 24 * hour;
    expect(await getFxRate(fxInput)).toMatchObject({
      ok: true,
      data: { status: "stale", asOf: fx.date },
    });
    time += 7 * 24 * hour;
    expect(await getFxRate(fxInput)).toEqual({
      ok: false,
      error: { code: "unavailable_data" },
    });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it.each([
    { ...fx, base: "INR", quote: "CHF" },
    { ...fx, rate: 0 },
    { ...fx, rate: -100 },
    { ...fx, rate: "100.25" },
    { ...fx, date: "2026-05-11" },
    { ...fx, date: "2026-02-30" },
  ])("rejects invalid upstream FX evidence", async (fixture) => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(Response.json(fixture));
    const getFxRate = createFxTool({ fetch, now: () => now });
    expect(await getFxRate(fxInput)).toEqual({
      ok: false,
      error: { code: "invalid_response" },
    });
  });

  it("bounds body time and handles rate limiting without retry", async () => {
    const stall = new Response(new ReadableStream({ start() {} }));
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(stall)
      .mockResolvedValueOnce(response(429));
    const getFxRate = createFxTool({ fetch, now: () => now, timeoutMs: 5 });
    expect(await getFxRate(fxInput)).toEqual({
      ok: false,
      error: { code: "timeout" },
    });
    expect(await getFxRate(fxInput)).toEqual({
      ok: false,
      error: { code: "rate_limited" },
    });
    expect(await getFxRate(fxInput)).toEqual({
      ok: false,
      error: { code: "rate_limited" },
    });
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
