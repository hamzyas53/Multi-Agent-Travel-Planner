import type { z } from "zod";
import type {
  attractionSchema,
  costSchema,
  fxEvidenceSchema,
  weatherEvidenceSchema,
} from "../schemas/evidence";
import type { confirmedTripSchema, currencySchema } from "../schemas/trip";
import type { evidenceSchema } from "../schemas/tools";
import { isForecastDate, maxFreshFxAgeDays } from "../schemas/evidence";
import { inclusiveDays } from "../schemas/trip";
import { dateAt } from "../tools/public-data";

export type Trip = z.infer<typeof confirmedTripSchema>;
export type Evidence = z.infer<typeof evidenceSchema>;
export type Place = z.infer<typeof attractionSchema>;
export type Cost = z.infer<typeof costSchema>;
type Currency = z.infer<typeof currencySchema>;

export function isRainLikely(
  day: NonNullable<Evidence["weather"]>["days"][number] | undefined,
) {
  return (
    day?.status === "available" && day.precipitationProbabilityPercent >= 60
  );
}

export function costCurrency(cost: Cost): Currency | undefined {
  if (cost.status === "known" && cost.amount.minorUnits > 0)
    return cost.amount.currency;
  if (cost.status === "estimate" && cost.highMinorUnits > 0)
    return cost.currency;
}

export function budgetInputs(trip: Trip, evidence: Evidence) {
  const { dates, budget } = trip;
  const days = inclusiveDays(dates.startDate, dates.endDate);
  const dailyCosts = (estimate: typeof budget.dailyFoodEstimate) =>
    estimate &&
    Array.from({ length: days }, () => ({
      ...estimate,
      status: "estimate" as const,
    }));
  return {
    constraints: trip,
    rates: evidence.fx,
    foodCosts: dailyCosts(budget.dailyFoodEstimate),
    localTransportCosts: dailyCosts(budget.dailyLocalTransportEstimate),
  };
}

export function requiredFxBases(trip: Trip, places: Place[]) {
  const {
    includedCategories,
    limit,
    lodgingEstimate,
    flightEstimate,
    dailyFoodEstimate,
    dailyLocalTransportEstimate,
  } = trip.budget;
  const bases = new Set<Currency>();
  if (includedCategories.includes("activities"))
    for (const { admission } of places) {
      const currency = costCurrency(admission);
      if (currency) bases.add(currency);
    }
  if (includedCategories.includes("food") && dailyFoodEstimate?.highMinorUnits)
    bases.add(dailyFoodEstimate.currency);
  if (
    includedCategories.includes("local_transport") &&
    dailyLocalTransportEstimate?.highMinorUnits
  )
    bases.add(dailyLocalTransportEstimate.currency);
  if (includedCategories.includes("lodging") && lodgingEstimate?.minorUnits)
    bases.add(lodgingEstimate.currency);
  if (includedCategories.includes("flights") && flightEstimate?.minorUnits)
    bases.add(flightEstimate.currency);
  bases.delete(limit.currency);
  return [...bases].sort();
}

export function matchesWeather(
  weather: z.infer<typeof weatherEvidenceSchema>,
  trip: Trip,
  timeZone: string,
) {
  return (
    weather.cityId === trip.cityId &&
    weather.requestedDates.startDate === trip.dates.startDate &&
    weather.requestedDates.endDate === trip.dates.endDate &&
    weather.days.every((day) => {
      if (day.status === "unavailable") return true;
      const inHorizon = isForecastDate(
        dateAt(Date.parse(day.forecastAsOf), timeZone),
        day.date,
      );
      return (
        day.forecastAsOf === day.source.retrievedAt &&
        inHorizon &&
        (day.source.kind === "fixture" ||
          (day.source.kind === "reference" &&
            day.source.id === "open-meteo" &&
            day.source.url === "https://open-meteo.com/"))
      );
    })
  );
}

export function matchesFx(
  rate: z.infer<typeof fxEvidenceSchema>,
  base: Currency,
  quote: Currency,
) {
  if (rate.base !== base || rate.quote !== quote) return false;
  if (rate.status === "unavailable") return true;
  const age =
    inclusiveDays(rate.asOf, rate.source.retrievedAt.slice(0, 10)) - 1;
  return (
    age >= 0 &&
    (rate.status === "stale" || age <= maxFreshFxAgeDays) &&
    (rate.source.kind === "fixture" ||
      (rate.source.kind === "reference" &&
        rate.source.id === "frankfurter" &&
        rate.source.url === "https://frankfurter.dev/"))
  );
}
