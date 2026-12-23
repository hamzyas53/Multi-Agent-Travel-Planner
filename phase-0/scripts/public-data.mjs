// Invoked explicitly in a fresh browser context. Nine anonymous GETs, no retries.
export async function publicData(placesOnly) {
  async function probe(url, inspect, headers = {}) {
    const start = performance.now();
    let status = null;
    try {
      const response = await fetch(url, {
        credentials: "omit", headers, signal: AbortSignal.timeout(8000),
      });
      status = response.status;
      if (!response.ok) throw new Error(`HTTP ${status}`);
      return { ...inspect(await response.json()), ok: true, status, ms: Math.round(performance.now() - start) };
    } catch (error) {
      return { ok: false, status, error: String(error), ms: Math.round(performance.now() - start) };
    }
  }

  const weather = placesOnly ? null : await probe(
    "https://api.open-meteo.com/v1/forecast?latitude=37.98&longitude=23.73&timezone=Europe%2FAthens&forecast_days=16&daily=temperature_2m_min,temperature_2m_max,precipitation_probability_max",
    ({ daily, daily_units, timezone }) => {
      const days = daily.time;
      if (days.length < 1 || days.length > 16 ||
        !["temperature_2m_min", "temperature_2m_max", "precipitation_probability_max"].every(
          (field) => daily[field].length === days.length && daily[field].some(Number.isFinite),
        )) throw new Error("Unexpected forecast arrays");
      return { timezone, days: days.length, first: days.at(0), last: days.at(-1), units: daily_units };
    },
  );

  const currencies = ["INR", "USD", "EUR", "GBP", "CHF", "TRY", "HUF"];
  const fx = [];
  for (const base of placesOnly ? [] : currencies) {
    const quotes = currencies.filter((quote) => quote !== base);
    const result = await probe(`https://api.frankfurter.dev/v2/rates?base=${base}&quotes=${quotes.join(",")}`, (rows) => {
      if (!quotes.every((quote) => rows.some((row) => row.base === base && row.quote === quote &&
        Number.isFinite(row.rate) && row.rate > 0 && /^\d{4}-\d{2}-\d{2}$/.test(row.date)))) {
        throw new Error("Missing required reference pair");
      }
      return { quotes, dates: [...new Set(rows.map(({ date }) => date))], example: rows[0] };
    });
    fx.push({ base, ...result });
    if (!result.ok) break;
  }

  const ids = {
    Istanbul: "Q12506", Budapest: "Q11819", Naples: "Q637248",
    Athens: "Q131013", Zurich: "Q685038", Paris: "Q243",
  };
  const query = new URLSearchParams({
    action: "wbgetentities", ids: Object.values(ids).join("|"),
    props: "labels|claims", languages: "en", format: "json",
    origin: "*", maxlag: "5",
  });
  const places = await probe(`https://www.wikidata.org/w/api.php?${query}`, ({ entities }) => ({
    records: Object.entries(ids).map(([city, id]) => {
      const entry = entities?.[id];
      const title = entry?.labels?.en?.value;
      const position = entry?.claims?.P625?.find(
        (claim) => claim.rank !== "deprecated" && claim.mainsnak?.datavalue?.type === "globecoordinate",
      )?.mainsnak.datavalue.value;
      if (entry?.id !== id || !title || !Number.isFinite(position?.latitude) ||
        !Number.isFinite(position?.longitude)) {
        throw new Error(`Missing item with coordinates for ${city}`);
      }
      const { latitude, longitude } = position;
      return { city, title, id, latitude, longitude };
    }),
  }), { "Api-User-Agent": "TravelPlannerPhase0/0.1 (one-off portfolio feasibility check)" });

  return { observedUtc: new Date().toISOString(), weather, fx, places };
}
