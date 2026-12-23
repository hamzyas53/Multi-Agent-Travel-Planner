import type { z } from "zod";
import type { itineraryDraftSchema } from "../schemas/itinerary";
import { tripDays } from "../schemas/trip";
import { isRainLikely, type Evidence, type Place, type Trip } from "./evidence";

export type Draft = z.infer<typeof itineraryDraftSchema>;
type Pace = Trip["preferences"]["pace"];
type WeatherDay = NonNullable<Evidence["weather"]>["days"][number];

const windows = {
  relaxed: [["10:00", "13:00"]],
  balanced: [
    ["10:00", "13:00"],
    ["14:30", "17:30"],
  ],
  busy: [
    ["09:00", "11:15"],
    ["11:45", "14:00"],
    ["15:00", "18:00"],
  ],
} as const;

export function timeWindows(pace: Pace) {
  return windows[pace];
}

export function minutes(time: string) {
  const [hour, minute] = time.split(":");
  return Number(hour) * 60 + Number(minute);
}

function clock(minutes: number) {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

export function addMinutes(time: string, duration: number) {
  return clock(minutes(time) + duration);
}

// Parent-site visits can already include the listed component.
const sharedSites = [
  ["Q131013", "Q10288", "Q1227044", "Q1328165"],
  ["Q46313", "Q252071"],
];

export function visitKey(placeId: string) {
  return sharedSites.find((group) => group.includes(placeId))?.[0] ?? placeId;
}

function distanceKm(a: Place["coordinates"], b: Place["coordinates"]) {
  const latitude = ((a.latitude + b.latitude) * Math.PI) / 360;
  const longitudeDelta = (a.longitude - b.longitude) * Math.cos(latitude);
  return 111 * Math.hypot(a.latitude - b.latitude, longitudeDelta);
}

function priceCeiling(place: Place, partySize: number) {
  const { admission } = place;
  if (admission.status === "unknown") return undefined;
  const ceiling =
    admission.status === "known"
      ? admission.amount.minorUnits
      : admission.highMinorUnits;
  return BigInt(ceiling) * BigInt(admission.per === "person" ? partySize : 1);
}

export function rankPlaces(
  places: Place[],
  trip: Trip,
  context: {
    weather?: WeatherDay;
    anchor: Place["coordinates"];
    previous?: Place;
    cheapest?: boolean;
  },
) {
  const { preferences } = trip;
  const activityBudget = trip.budget.includedCategories.includes("activities");
  const rain = isRainLikely(context.weather);
  return places
    .map((place) => {
      const interests = (place.interests ?? [place.category]).filter(
        (interest) => preferences.interests.includes(interest),
      ).length;
      const weatherScore =
        rain && preferences.preferIndoorsInRain
          ? place.setting === "indoor"
            ? 12
            : place.setting === "outdoor"
              ? -12
              : 0
          : 0;
      const price = priceCeiling(place, trip.partySize);
      const priceScore =
        activityBudget && price !== undefined ? (price === 0n ? 4 : 3) : 0;
      const score =
        8 * interests +
        (preferences.interests.includes(place.category) ? 4 : 0) +
        (place.setting === preferences.setting ? 6 : 0) +
        weatherScore +
        priceScore +
        (context.previous && context.previous.category !== place.category
          ? 4
          : 0) -
        Math.min(8, distanceKm(place.coordinates, context.anchor)) -
        (place.visitDuration?.minutes ?? 180) / 60;
      return { place, score, price };
    })
    .sort((a, b) => {
      if (context.cheapest && a.price !== b.price) {
        if (a.price === undefined) return 1;
        if (b.price === undefined) return -1;
        return a.price < b.price ? -1 : 1;
      }
      return (
        b.score - a.score ||
        Number(a.place.id.slice(1)) - Number(b.place.id.slice(1))
      );
    })
    .map(({ place }) => place);
}

export function buildItinerary(
  trip: Trip,
  evidence: Evidence,
  center: Place["coordinates"],
  cheapest = false,
  retainedDays: Draft["days"] = [],
): Draft {
  const retained = new Map(retainedDays.map((day) => [day.date, day]));
  const used = new Set(
    retainedDays.flatMap(({ slots }) =>
      slots.flatMap(({ placeId, alternativePlaceId }) =>
        alternativePlaceId
          ? [visitKey(placeId), visitKey(alternativePlaceId)]
          : [visitKey(placeId)],
      ),
    ),
  );
  const byId = new Map(evidence.places.map((place) => [place.id, place]));
  let previous: Place | undefined;
  const days: Draft["days"] = tripDays(trip.dates).map((date) => {
    const existing = retained.get(date);
    if (existing) return existing;
    const slots: Draft["days"][number]["slots"] = [];
    const weather = evidence.weather?.days.find((day) => day.date === date);
    let anchor = center;
    for (const [startTime, end] of timeWindows(trip.preferences.pace)) {
      const room = minutes(end) - minutes(startTime);
      const eligible = evidence.places.filter(
        (place) =>
          !used.has(visitKey(place.id)) &&
          (place.visitDuration?.minutes ?? Infinity) <= room,
      );
      const [place] = rankPlaces(eligible, trip, {
        anchor,
        previous,
        weather,
        cheapest,
      });
      if (!place) continue;
      const endTime = clock(minutes(startTime) + place.visitDuration!.minutes);
      slots.push({
        placeId: place.id,
        startTime,
        endTime,
        cost: place.admission,
      });
      used.add(visitKey(place.id));
      anchor = place.coordinates;
      previous = place;
    }
    return { date, slots };
  });
  for (const { date, slots } of days) {
    if (retained.has(date)) continue;
    const weather = evidence.weather?.days.find((day) => day.date === date);
    for (const slot of slots) {
      const primary = byId.get(slot.placeId)!;
      const room = minutes(slot.endTime) - minutes(slot.startTime);
      const eligible = evidence.places.filter(
        (place) =>
          !used.has(visitKey(place.id)) &&
          (place.visitDuration?.minutes ?? Infinity) <= room,
      );
      const [alternative] = rankPlaces(eligible, trip, {
        anchor: primary.coordinates,
        weather,
      });
      if (alternative) {
        slot.alternativePlaceId = alternative.id;
        used.add(visitKey(alternative.id));
      }
    }
  }
  return {
    cityId: trip.cityId,
    explanation:
      "Rule-based activity draft. Times are destination-local planning slots. Check venue access and hours before visiting.",
    days,
  };
}
