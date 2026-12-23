import { useId, type ReactNode } from "react";
import type { Evidence, Place, Trip } from "../planner/evidence";
import { isRainLikely } from "../planner/evidence";
import { editActivity, swapOptions, type Review } from "../planner/revision";
import { getCity } from "../tools/catalog";
import { budgetCategorySchema } from "../schemas/trip";
import { errorMessage } from "../schemas/errors";
import type { RunEvent } from "../schemas/run";
import type {
  budgetResultSchema,
  validationResultSchema,
} from "../schemas/itinerary";
import type { z } from "zod";
import { categoryLabels, type Mode } from "./TripForm";

type Budget = z.infer<typeof budgetResultSchema>;
type Validation = z.infer<typeof validationResultSchema>;
type WeatherDay = NonNullable<Evidence["weather"]>["days"][number];

const titles: Record<RunEvent["step"], string> = {
  input: "Trip details",
  clarification: "Clarification",
  coordinator: "Coordination",
  tool_selection: "Tool selection",
  tool: "Tool",
  evidence: "Evidence collection",
  itinerary: "Itinerary proposal",
  budget: "Budget calculation",
  validation: "Constraint validation",
  correction: "Repair",
  fallback: "Rule-based fallback",
  review: "Human review",
  storage: "Local storage",
};
const toolLabels: Record<NonNullable<RunEvent["tool"]>, string> = {
  resolve_destination: "Resolve destination",
  search_places: "Search catalog",
  get_weather: "Get weather",
  get_fx_rate: "Get FX reference rate",
  calculate_budget: "Calculate budget",
  validate_plan: "Validate plan",
  save_itinerary: "Save itinerary",
};
export const modeLabel = {
  guest: "Rule-based planning",
  simulated: "Simulated agent workflow",
  live: "Live AI agents",
};

export function eventLabel(event: RunEvent) {
  return event.tool ? toolLabels[event.tool] : titles[event.step];
}

function humanize(value: string) {
  return value.replaceAll("_", " ");
}

export function Timeline({ events, mode }: { events: RunEvent[]; mode: Mode }) {
  if (!events.length) return null;
  return (
    <details className="panel timeline" id="timeline">
      <summary>
        How this plan was built <span className="pill">{modeLabel[mode]}</span>
      </summary>
      {mode === "simulated" && (
        <p className="muted small">
          Agent replies came from fixtures. Timings measure local workflow
          operations.
        </p>
      )}
      {mode === "live" && (
        <p className="muted small">
          Two agent roles were answered by an AI model through Groq. Code
          checked every reply.
        </p>
      )}
      <ol>
        {events.map((event, index) => (
          <li key={index}>
            <div>
              <strong>{eventLabel(event)}</strong>
              {event.promptVersion && (
                <span className="small muted">
                  {" "}
                  · {event.mode === "live" ? "AI" : "Simulated"}{" "}
                  {event.promptVersion}
                </span>
              )}
              <p>
                {event.status === "failed"
                  ? errorMessage(event.errorCode)
                  : event.status === "started"
                    ? "Started"
                    : `${humanize(event.outcome ?? event.status)}${event.reason ? ` · ${errorMessage(event.reason)}` : ""}`}
              </p>
            </div>
            {event.status !== "started" && (
              <span className="pill">
                {event.status} · {event.durationMs} ms
              </span>
            )}
          </li>
        ))}
      </ol>
    </details>
  );
}

export function longDate(date: string) {
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(date));
}

function money(currency: string, minorUnits: number) {
  return new Intl.NumberFormat("en", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(minorUnits / 100);
}

function range({
  currency,
  lowMinorUnits,
  highMinorUnits,
}: {
  currency: string;
  lowMinorUnits: number;
  highMinorUnits: number;
}) {
  return lowMinorUnits === highMinorUnits
    ? money(currency, lowMinorUnits)
    : `${money(currency, lowMinorUnits)}–${money(currency, highMinorUnits)}`;
}

function costLabel(cost: Place["admission"]) {
  if (cost.status === "unknown") return "Admission price unknown";
  const { per } = cost;
  return cost.status === "estimate"
    ? `${range(cost)} estimated per ${per}`
    : `${money(cost.amount.currency, cost.amount.minorUnits)} per ${per} · ${cost.basis === "sourced" ? "Sourced admission" : "Estimate"}`;
}

export function BudgetPanel({
  budget,
  trip,
  evidence,
}: {
  budget?: Budget;
  trip: Trip;
  evidence: Evidence;
}) {
  const heading = useId();
  const { limit, includedCategories } = trip.budget;
  const excluded = budgetCategorySchema.options.filter(
    (category) => !includedCategories.includes(category),
  );
  return (
    <section className="panel budget-panel" aria-labelledby={heading}>
      <div className="panel-heading">
        <h2 id={heading}>Trip budget</h2>
        <p>
          Party limit {money(limit.currency, limit.minorUnits)} ·{" "}
          {limit.currency}
        </p>
      </div>
      {budget ? (
        <>
          <div
            className={`budget-total ${budget.status === "within_budget" ? "positive" : "warning"}`}
          >
            <span>
              {
                {
                  incomplete: "Known subtotal · incomplete budget",
                  uncertain: "Estimate range crosses the limit",
                  within_budget: "Estimated total · within budget",
                  over_budget: "Estimated total · over budget",
                }[budget.status]
              }
            </span>
            <strong>
              {budget.status === "incomplete"
                ? budget.knownSubtotalRange
                  ? range(budget.knownSubtotalRange)
                  : money(
                      budget.knownSubtotal.currency,
                      budget.knownSubtotal.minorUnits,
                    )
                : range(budget.estimatedTotal)}
            </strong>
            {budget.status !== "incomplete" && (
              <span>
                {budget.status !== "over_budget" &&
                  budget.remaining &&
                  `Remaining ${range(budget.remaining)}`}
                {budget.status === "uncertain" &&
                  budget.remaining &&
                  budget.overage &&
                  " · "}
                {budget.status !== "within_budget" &&
                  budget.overage &&
                  `Estimated overage ${range(budget.overage)}`}
              </span>
            )}
          </div>
          <dl className="breakdown">
            {includedCategories.map((category) => {
              const line = budget.breakdown?.find(
                (line) => line.category === category,
              );
              const missing =
                budget.status === "incomplete" &&
                budget.missingCategories.includes(category);
              return (
                <div key={category}>
                  <dt>{categoryLabels[category]}</dt>
                  <dd>
                    {line ? range(line.estimate) : "Unknown"}
                    {line && missing && " + unknown"}
                  </dd>
                </div>
              );
            })}
          </dl>
          {budget.status === "incomplete" && (
            <details className="budget-missing">
              <summary>Unknown cost entries</summary>
              <ul>
                {budget.missingCosts?.map((entry, index) => (
                  <li key={index}>
                    {categoryLabels[entry.category]}
                    {entry.entryIndex !== undefined &&
                      ` · entry ${entry.entryIndex + 1}`}{" "}
                    · {humanize(entry.reason)}
                    {entry.originalCost &&
                      entry.originalCost.status !== "unknown" &&
                      ` · ${costLabel(entry.originalCost)}`}
                  </li>
                )) ??
                  budget.missingCategories.map((category) => (
                    <li key={category}>{categoryLabels[category]}</li>
                  ))}
              </ul>
            </details>
          )}
        </>
      ) : (
        <p className="muted">
          A budget total could not be calculated for this result.
        </p>
      )}
      <p className="small muted">
        Excluded:{" "}
        {excluded.length
          ? excluded.map((category) => categoryLabels[category]).join(", ")
          : "None"}
        .
      </p>
      <p className="small muted">
        Food, transport, accommodation and flights use your estimates where
        supplied. Alternatives are priced when added to the schedule.
      </p>
      {evidence.fx.length > 0 && (
        <details>
          <summary>Currency conversion</summary>
          <ul>
            {evidence.fx.map((rate) => (
              <li key={rate.base}>
                {rate.base}/{rate.quote} · {rate.status}
                {rate.status === "unavailable" ? (
                  ` · ${humanize(rate.reason)}`
                ) : (
                  <>
                    {" "}
                    · 1 {rate.base} = {rate.rate} {rate.quote} · as of{" "}
                    {rate.asOf} · <Source source={rate.source} />
                  </>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function Source({
  source,
  children,
}: {
  source: Place["source"];
  children?: ReactNode;
}) {
  return source.kind === "reference" ? (
    <a href={source.url}>{children ?? source.name}</a>
  ) : (
    <span>{children ?? source.name}</span>
  );
}

function Weather({ day }: { day?: WeatherDay }) {
  if (!day || day.status === "unavailable") {
    return (
      <p className="weather muted">
        {day?.reason === "outside_coverage"
          ? "Date outside forecast coverage"
          : "Forecast unavailable"}
      </p>
    );
  }
  return (
    <div className="weather">
      <strong>
        {day.status === "stale"
          ? "Stale forecast snapshot"
          : "Forecast snapshot"}
      </strong>
      <span>
        {day.lowCelsius}–{day.highCelsius} °C · up to{" "}
        {day.precipitationProbabilityPercent}% precipitation probability
      </span>
      <span className="small muted">
        <Source source={day.source} /> · retrieved{" "}
        <time dateTime={day.forecastAsOf}>
          {new Date(day.forecastAsOf).toLocaleString("en", { timeZone: "UTC" })}{" "}
          UTC
        </time>
        {day.source.id === "open-meteo" && (
          <>
            {" "}
            ·{" "}
            <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>
          </>
        )}
      </span>
    </div>
  );
}

export function ValidationNotes({ validation }: { validation?: Validation }) {
  const heading = useId();
  if (!validation) return null;
  return (
    <section className="panel validation-panel" aria-labelledby={heading}>
      <div className="panel-heading">
        <h2 id={heading}>Validation &amp; evidence</h2>
        <p>
          {validation.status === "passed"
            ? "Hard constraints passed"
            : "Hard constraints failed"}
        </p>
      </div>
      {validation.issues.length > 0 && (
        <ul className="notes">
          {validation.issues.map((issue, index) => (
            <li key={index}>
              <strong>
                {issue.severity === "error" ? "Issue" : "Warning"}
              </strong>{" "}
              · {issue.date && `${longDate(issue.date)} · `}
              {issue.explanation ?? humanize(issue.code)}
            </li>
          ))}
        </ul>
      )}
      <p className="small muted">
        Local time slots and approximate geographic grouping guide the schedule.
        Check venue access, hours and travel times independently.
      </p>
    </section>
  );
}

export function Itinerary({
  review,
  disabled,
  onEdit,
  onRegenerate,
}: {
  review: Review;
  disabled: boolean;
  onEdit: (
    date: string,
    index: number,
    edit: Parameters<typeof editActivity>[3],
  ) => void;
  onRegenerate: (date: string) => void;
}) {
  const { revision, evidence } = review;
  const { constraints, draft } = revision;
  const city = getCity(constraints.cityId);
  const places = new Map(evidence.places.map((place) => [place.id, place]));
  return (
    <section className="itinerary" aria-labelledby="itinerary-heading">
      <div className="panel-heading section-heading">
        <h2 id="itinerary-heading">Day by day</h2>
        <p>Local time · {city.timeZone}</p>
      </div>
      {draft.days.map(({ date, slots }, dayIndex) => {
        const weather = evidence.weather?.days.find(
          (entry) => entry.date === date,
        );
        return (
          <section
            className="panel day"
            key={date}
            aria-labelledby={`day-${date}`}
          >
            <div className="day-heading">
              <div>
                <span className="eyebrow">Day {dayIndex + 1}</span>
                <h3 id={`day-${date}`} tabIndex={-1}>
                  {longDate(date)}
                </h3>
              </div>
              <button
                type="button"
                className="small no-print"
                disabled={disabled}
                aria-label={`Rebuild day ${dayIndex + 1}`}
                onClick={() => onRegenerate(date)}
              >
                Rebuild day
              </button>
            </div>
            <Weather day={weather} />
            {slots.length === 0 && (
              <p className="notice">
                This day has no scheduled visits. Rebuild the day to fill it
                from the catalog.
              </p>
            )}
            <ol className="activities">
              {slots.map((slot, index) => {
                const place = places.get(slot.placeId);
                if (!place) return null;
                const alternative = slot.alternativePlaceId
                  ? places.get(slot.alternativePlaceId)
                  : undefined;
                const options = swapOptions(review, slot);
                return (
                  <li className="activity" key={slot.placeId}>
                    <span className="activity-time">
                      {slot.startTime}–{slot.endTime}
                    </span>
                    <div>
                      <h4>
                        <Source source={place.source}>{place.name}</Source>
                      </h4>
                      <p className="small muted">
                        {place.category} ·{" "}
                        {place.setting === "unknown"
                          ? "Setting unknown"
                          : place.setting}
                        {place.visitDuration &&
                          ` · about ${place.visitDuration.minutes} min`}
                      </p>
                      <p className="small">
                        {costLabel(slot.cost)}
                        {place.admissionScope && place.admissionSource && (
                          <>
                            {" "}
                            ·{" "}
                            <Source source={place.admissionSource}>
                              {place.admissionScope}
                            </Source>
                          </>
                        )}
                        {place.venueSource && (
                          <>
                            {" "}
                            ·{" "}
                            <Source source={place.venueSource}>
                              Venue information
                            </Source>
                          </>
                        )}
                      </p>
                      {alternative && (
                        <p className="alternative small">
                          {isRainLikely(weather) &&
                          alternative.setting === "indoor"
                            ? "Indoor rain alternative: "
                            : "Suggested alternative: "}
                          <Source source={alternative.source}>
                            {alternative.name}
                          </Source>{" "}
                          · {costLabel(alternative.admission)}
                        </p>
                      )}
                      <div className="activity-actions no-print">
                        {options.length > 0 && (
                          <select
                            aria-label={`Swap ${place.name}`}
                            disabled={disabled}
                            value=""
                            onChange={(event) =>
                              onEdit(date, index, {
                                kind: "swap",
                                placeId: event.target.value,
                              })
                            }
                          >
                            <option value="" disabled>
                              Swap visit
                            </option>
                            {options.map((option) => (
                              <option value={option.id} key={option.id}>
                                {option.name}
                              </option>
                            ))}
                          </select>
                        )}
                        <button
                          type="button"
                          disabled={disabled || index === 0}
                          aria-label={`Move ${place.name} earlier`}
                          onClick={() =>
                            onEdit(date, index, { kind: "move", offset: -1 })
                          }
                        >
                          Earlier
                        </button>
                        <button
                          type="button"
                          disabled={disabled || index === slots.length - 1}
                          aria-label={`Move ${place.name} later`}
                          onClick={() =>
                            onEdit(date, index, { kind: "move", offset: 1 })
                          }
                        >
                          Later
                        </button>
                        <button
                          className="danger"
                          type="button"
                          disabled={disabled}
                          aria-label={`Remove ${place.name}`}
                          onClick={() =>
                            onEdit(date, index, { kind: "remove" })
                          }
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ol>
          </section>
        );
      })}
    </section>
  );
}
