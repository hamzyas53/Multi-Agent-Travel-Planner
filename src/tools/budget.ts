import type { z } from "zod";
import { failure } from "../schemas/errors";
import {
  maxFreshFxAgeDays,
  type costSchema,
  type fxEvidenceSchema,
} from "../schemas/evidence";
import type { budgetResultSchema } from "../schemas/itinerary";
import {
  calculateBudget as operation,
  calculateBudgetResult,
} from "../schemas/tools";
import {
  budgetCategorySchema,
  inclusiveDays,
  type currencySchema,
} from "../schemas/trip";

type Cost = z.infer<typeof costSchema>;
type Currency = z.infer<typeof currencySchema>;
type Incomplete = Extract<
  z.infer<typeof budgetResultSchema>,
  { status: "incomplete" }
>;
type MissingCost = NonNullable<Incomplete["missingCosts"]>[number];
type Range = { low: bigint; high: bigint };

const maxAmount = BigInt(Number.MAX_SAFE_INTEGER);

function convert(minorUnits: number, quantity: bigint, rate: string) {
  const [whole, fraction = ""] = rate.split(".");
  const numerator = BigInt(`${whole}${fraction}`);
  const denominator = 10n ** BigInt(fraction.length);
  return (
    (BigInt(minorUnits) * quantity * numerator + denominator / 2n) / denominator
  );
}

function estimate(
  cost: Exclude<Cost, { status: "unknown" }>,
  partySize: number,
  rate: string,
): Range {
  const quantity = cost.per === "person" ? BigInt(partySize) : 1n;
  const low =
    cost.status === "known" ? cost.amount.minorUnits : cost.lowMinorUnits;
  const high =
    cost.status === "known" ? cost.amount.minorUnits : cost.highMinorUnits;
  return {
    low: convert(low, quantity, rate),
    high: convert(high, quantity, rate),
  };
}

function userAmount(
  amount: { currency: Currency; minorUnits: number } | undefined,
): Cost[] {
  return amount
    ? [{ status: "known", basis: "user_estimate", per: "party", amount }]
    : [];
}

function isFreshRate(rate: z.infer<typeof fxEvidenceSchema>) {
  if (rate.status !== "available") return false;
  const elapsed =
    inclusiveDays(rate.asOf, rate.source.retrievedAt.slice(0, 10)) - 1;
  return elapsed >= 0 && elapsed <= maxFreshFxAgeDays;
}

export function calculateBudget(input: unknown) {
  const parsed = operation.shape.args.safeParse(input);
  if (!parsed.success) return failure("invalid_input");
  const {
    draft,
    constraints,
    rates,
    foodCosts,
    localTransportCosts,
    unplannedActivities = 0,
  } = parsed.data;
  if (
    draft.cityId !== constraints.cityId ||
    draft.days.some(
      ({ date }) =>
        date < constraints.dates.startDate || date > constraints.dates.endDate,
    )
  )
    return failure("invalid_input");

  const { limit, includedCategories, lodgingEstimate, flightEstimate } =
    constraints.budget;
  const currency = limit.currency;
  const byPair = new Map(
    rates.map((rate) => [`${rate.base}/${rate.quote}`, rate]),
  );
  if (byPair.size !== rates.length) return failure("invalid_input");

  const costs = {
    activities: [
      ...draft.days.flatMap(({ slots }) => slots.map(({ cost }) => cost)),
      ...Array.from({ length: unplannedActivities }, (): Cost => ({
        status: "unknown",
        reason: "missing_price",
      })),
    ],
    food: foodCosts ?? [],
    local_transport: localTransportCosts ?? [],
    lodging: userAmount(lodgingEstimate),
    flights: userAmount(flightEstimate),
  };
  const moneyRange = ({ low, high }: Range) => ({
    currency,
    lowMinorUnits: Number(low),
    highMinorUnits: Number(high),
  });

  const total = { low: 0n, high: 0n };
  const missingCosts: MissingCost[] = [];
  const breakdown = [];
  for (const category of budgetCategorySchema.options) {
    if (!includedCategories.includes(category)) continue;
    const lines = costs[category];
    if (lines.length === 0)
      missingCosts.push({ category, reason: "missing_cost" });
    const subtotal = { low: 0n, high: 0n };
    for (const [entryIndex, cost] of lines.entries()) {
      if (cost.status === "unknown") {
        missingCosts.push({
          category,
          entryIndex,
          reason: cost.reason,
          originalCost: cost,
        });
        continue;
      }
      const from =
        cost.status === "known" ? cost.amount.currency : cost.currency;
      const fx = byPair.get(`${from}/${currency}`);
      const rate =
        from === currency ||
        (cost.status === "known"
          ? cost.amount.minorUnits === 0
          : cost.highMinorUnits === 0)
          ? "1"
          : fx?.status === "available" && isFreshRate(fx)
            ? fx.rate
            : undefined;
      if (!rate) {
        missingCosts.push({
          category,
          entryIndex,
          reason: "missing_fx",
          originalCost: cost,
        });
        continue;
      }
      const range = estimate(cost, constraints.partySize, rate);
      subtotal.low += range.low;
      subtotal.high += range.high;
    }
    total.low += subtotal.low;
    total.high += subtotal.high;
    if (total.high > maxAmount) return failure("invalid_input");
    breakdown.push({ category, estimate: moneyRange(subtotal) });
  }

  if (missingCosts.length > 0) {
    return calculateBudgetResult.parse({
      ok: true,
      data: {
        status: "incomplete",
        knownSubtotal: { currency, minorUnits: Number(total.low) },
        knownSubtotalRange: moneyRange(total),
        breakdown,
        missingCategories: [
          ...new Set(missingCosts.map(({ category }) => category)),
        ],
        missingCosts,
      },
    });
  }

  const budget = BigInt(limit.minorUnits);
  const positive = (value: bigint) => (value > 0n ? value : 0n);
  const status =
    total.high <= budget
      ? "within_budget"
      : total.low > budget
        ? "over_budget"
        : "uncertain";
  return calculateBudgetResult.parse({
    ok: true,
    data: {
      status,
      estimatedTotal: moneyRange(total),
      breakdown,
      remaining: moneyRange({
        low: positive(budget - total.high),
        high: positive(budget - total.low),
      }),
      overage: moneyRange({
        low: positive(total.low - budget),
        high: positive(total.high - budget),
      }),
    },
  });
}
