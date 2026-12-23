import { z } from "zod";
import { failure } from "../schemas/errors";
import {
  currencyPairSchema,
  maxFreshFxAgeDays,
  positiveDecimalSchema,
} from "../schemas/evidence";
import { getFxRate as operation, getFxRateResult } from "../schemas/tools";
import { calendarDateSchema, inclusiveDays } from "../schemas/trip";
import {
  createPublicDataRequest,
  hourMs,
  type PublicDataOptions,
} from "./public-data";

const responseSchema = currencyPairSchema.strip().extend({
  date: calendarDateSchema,
  rate: z.number().positive().transform(String).pipe(positiveDecimalSchema),
});

const refreshMs = 24 * hourMs;
const staleCacheMs = 7 * refreshMs;
type Snapshot = z.infer<typeof responseSchema> & { retrievedAt: number };
type FetchOutcome =
  | { snapshot: Snapshot }
  | {
      error:
        | "no_data"
        | "unavailable_data"
        | "invalid_response"
        | "timeout"
        | "rate_limited";
    };

export function createFxTool(options: PublicDataOptions = {}) {
  const now = options.now ?? Date.now;
  const request = createPublicDataRequest(options);
  const cache = new Map<string, Snapshot>();
  const pending = new Map<string, Promise<FetchOutcome>>();

  async function refresh(
    base: Snapshot["base"],
    quote: Snapshot["quote"],
  ): Promise<FetchOutcome> {
    const url = new URL(`https://api.frankfurter.dev/v2/rate/${base}/${quote}`);
    const response = await request(url);
    if (!response.ok) return { error: response.code };

    const parsed = responseSchema.safeParse(response.data);
    const retrievedAt = now();
    if (
      !parsed.success ||
      parsed.data.base !== base ||
      parsed.data.quote !== quote ||
      parsed.data.date > new Date(retrievedAt).toISOString().slice(0, 10)
    ) {
      return { error: "invalid_response" };
    }
    const snapshot = { ...parsed.data, retrievedAt };
    cache.set(`${base}/${quote}`, snapshot);
    return { snapshot };
  }

  return async function getFxRate(input: unknown) {
    const parsed = operation.shape.args.safeParse(input);
    if (!parsed.success) return failure("invalid_input");
    const { base, quote } = parsed.data;
    const time = now();
    const today = new Date(time).toISOString().slice(0, 10);
    if (base === quote) {
      return getFxRateResult.parse({
        ok: true,
        data: {
          base,
          quote,
          status: "available",
          rate: "1",
          asOf: today,
          source: {
            kind: "derived",
            id: "same-currency",
            name: "Same-currency identity",
            retrievedAt: new Date(time).toISOString(),
          },
        },
      });
    }

    const pair = `${base}/${quote}`;
    const cached = cache.get(pair);
    const age = cached ? time - cached.retrievedAt : Infinity;
    let snapshot = cached;
    let fallback = false;
    if (!cached || age < 0 || age >= refreshMs) {
      let flight = pending.get(pair);
      if (!flight) {
        flight = refresh(base, quote).finally(() => pending.delete(pair));
        pending.set(pair, flight);
      }
      const outcome = await flight;
      if ("snapshot" in outcome) {
        snapshot = outcome.snapshot;
      } else if (outcome.error === "no_data") {
        return getFxRateResult.parse({
          ok: true,
          data: {
            base,
            quote,
            status: "unavailable",
            reason: "no_data",
          },
        });
      } else if (
        cached &&
        age >= 0 &&
        age <= staleCacheMs &&
        outcome.error !== "invalid_response"
      ) {
        fallback = true;
      } else {
        return failure(outcome.error);
      }
    }

    const { rate, date: asOf, retrievedAt } = snapshot!;
    const stale =
      fallback || inclusiveDays(asOf, today) - 1 > maxFreshFxAgeDays;
    return getFxRateResult.parse({
      ok: true,
      data: {
        base,
        quote,
        status: stale ? "stale" : "available",
        rate,
        asOf,
        source: {
          kind: "reference",
          id: "frankfurter",
          name: "Frankfurter",
          url: "https://frankfurter.dev/",
          retrievedAt: new Date(retrievedAt).toISOString(),
        },
      },
    });
  };
}

export const getFxRate = createFxTool();
