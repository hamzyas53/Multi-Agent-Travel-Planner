import type { FormEvent } from "react";
import {
  cityIdSchema,
  currencySchema,
  interestSchema,
  budgetCategorySchema,
} from "../schemas/trip";
import { getCity } from "../tools/catalog";
import { liveAgentUrl } from "./live-config";
import { tripPresets, type FieldErrors, type TripFields } from "./trip-form";

export const categoryLabels = {
  activities: "Activities",
  food: "Food",
  local_transport: "Local transport",
  lodging: "Accommodation",
  flights: "Flights",
};
const interestLabels = {
  sightseeing: "Sightseeing",
  museum: "Museums",
  park: "Parks",
  culture: "Culture",
  food: "Food",
};

export type Scenario = "standard" | "clarification" | "fallback";
export type Mode = "guest" | "simulated" | "live";

function CurrencyOptions() {
  return currencySchema.options.map((currency) => (
    <option key={currency}>{currency}</option>
  ));
}

export function TripForm({
  fields,
  errors,
  onChange,
  onSubmit,
  onApply,
  busy,
  hasReview,
  mode,
  setMode,
  scenario,
  setScenario,
  publicData,
  setPublicData,
  continuing,
  planning,
  onCancel,
  canApply,
}: {
  fields: TripFields;
  errors: FieldErrors;
  onChange: (fields: TripFields) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onApply: () => void;
  busy: boolean;
  hasReview: boolean;
  mode: Mode;
  setMode: (mode: Mode) => void;
  scenario: Scenario;
  setScenario: (scenario: Scenario) => void;
  publicData: boolean;
  setPublicData: (value: boolean) => void;
  continuing: boolean;
  planning: boolean;
  onCancel: () => void;
  canApply: boolean;
}) {
  const city = getCity(fields.cityId);
  function update<Key extends keyof TripFields>(
    key: Key,
    value: TripFields[Key],
  ) {
    onChange({ ...fields, [key]: value });
  }
  function invalid(field: keyof FieldErrors) {
    return {
      "aria-invalid": errors[field] ? true : undefined,
      "aria-describedby": errors[field] ? `error-${field}` : undefined,
    };
  }
  function error(field: keyof FieldErrors) {
    return (
      errors[field] && (
        <span className="field-error" id={`error-${field}`}>
          {errors[field]}
        </span>
      )
    );
  }
  function toggle<Item>(items: Item[], item: Item) {
    return items.includes(item)
      ? items.filter((value) => value !== item)
      : [...items, item];
  }

  return (
    <section className="setup panel" id="setup" aria-labelledby="setup-title">
      <div className="panel-heading">
        <h2 id="setup-title">Trip setup</h2>
        <p>Choose one city and up to seven days.</p>
      </div>
      <form onSubmit={onSubmit} noValidate>
        <fieldset
          disabled={busy}
          className="setup-fields"
          aria-label="Trip configuration"
        >
          <div className="example-row">
            <span id="example-label">Try an example</span>
            <select
              aria-labelledby="example-label"
              value=""
              onChange={(event) => {
                const preset =
                  tripPresets[event.target.value as keyof typeof tripPresets];
                if (preset) onChange(structuredClone(preset));
              }}
            >
              <option value="" disabled>
                Choose a preset
              </option>
              <option value="paris">Paris museum break</option>
              <option value="athens">Athens culture trip</option>
              <option value="budapest">Budapest weekend</option>
            </select>
          </div>
          <label className="field">
            Destination
            <select
              value={fields.cityId}
              {...invalid("cityId")}
              onChange={(event) => {
                const cityId = cityIdSchema.parse(event.target.value);
                const currency = getCity(cityId).localCurrency;
                onChange({
                  ...fields,
                  cityId,
                  food:
                    fields.food.currency === currency
                      ? fields.food
                      : { ...fields.food, currency, low: "", high: "" },
                  transport:
                    fields.transport.currency === currency
                      ? fields.transport
                      : { ...fields.transport, currency, low: "", high: "" },
                });
              }}
            >
              {cityIdSchema.options.map((id) => (
                <option key={id} value={id}>
                  {getCity(id).name}
                </option>
              ))}
            </select>
            {error("cityId")}
          </label>
          <div className="field-grid">
            <label className="field">
              Schedule
              <select
                value={fields.schedule}
                onChange={(event) =>
                  update(
                    "schedule",
                    event.target.value as TripFields["schedule"],
                  )
                }
              >
                <option value="dates">Date range</option>
                <option value="duration">Trip duration</option>
              </select>
            </label>
            <label className="field">
              Travelers
              <input
                type="number"
                min="1"
                max="6"
                required
                value={fields.partySize}
                {...invalid("partySize")}
                onChange={(event) => update("partySize", event.target.value)}
              />
              {error("partySize")}
            </label>
            <label className="field">
              Start date
              <input
                type="date"
                required
                value={fields.startDate}
                {...invalid("startDate")}
                onChange={(event) => update("startDate", event.target.value)}
              />
              {error("startDate")}
            </label>
            {fields.schedule === "dates" ? (
              <label className="field">
                End date
                <input
                  type="date"
                  required
                  value={fields.endDate}
                  {...invalid("endDate")}
                  onChange={(event) => update("endDate", event.target.value)}
                />
                {error("endDate")}
              </label>
            ) : (
              <label className="field">
                Number of days
                <input
                  type="number"
                  min="1"
                  max="7"
                  required
                  value={fields.days}
                  {...invalid("days")}
                  onChange={(event) => update("days", event.target.value)}
                />
                {error("days")}
              </label>
            )}
          </div>
          <fieldset className="option-group" {...invalid("interests")}>
            <legend>Interests</legend>
            <div className="option-list">
              {interestSchema.options.map((interest) => (
                <label className="option" key={interest}>
                  <input
                    type="checkbox"
                    checked={fields.interests.includes(interest)}
                    onChange={() =>
                      update("interests", toggle(fields.interests, interest))
                    }
                  />
                  {interestLabels[interest]}
                </label>
              ))}
            </div>
            {error("interests")}
          </fieldset>
          <label className="field">
            Travel pace
            <select
              value={fields.pace}
              {...invalid("pace")}
              onChange={(event) =>
                update("pace", event.target.value as TripFields["pace"])
              }
            >
              <option value="relaxed">Relaxed · 1 visit per day</option>
              <option value="balanced">Balanced · 2 visits per day</option>
              <option value="busy">Busy · 3 visits per day</option>
            </select>
            {error("pace")}
          </label>
          <fieldset className="budget-fields option-group">
            <legend>Trip budget</legend>
            <div className="field-grid">
              <label className="field">
                Party limit
                <input
                  inputMode="decimal"
                  required
                  value={fields.amount}
                  {...invalid("amount")}
                  onChange={(event) => update("amount", event.target.value)}
                />
                {error("amount")}
              </label>
              <label className="field">
                Base currency
                <select
                  value={fields.currency}
                  {...invalid("currency")}
                  onChange={(event) =>
                    update("currency", currencySchema.parse(event.target.value))
                  }
                >
                  <CurrencyOptions />
                </select>
                {error("currency")}
              </label>
            </div>
            <fieldset className="option-group" {...invalid("categories")}>
              <legend>Included expenses</legend>
              <div className="option-list">
                {budgetCategorySchema.options.map((category) => (
                  <label className="option" key={category}>
                    <input
                      type="checkbox"
                      checked={fields.categories.includes(category)}
                      onChange={() =>
                        update(
                          "categories",
                          toggle(fields.categories, category),
                        )
                      }
                    />
                    {categoryLabels[category]}
                  </label>
                ))}
              </div>
              {error("categories")}
            </fieldset>
            <details
              open={
                errors.food ||
                errors.transport ||
                errors.lodging ||
                errors.flights
                  ? true
                  : undefined
              }
            >
              <summary>Optional cost estimates</summary>
              <p className="small muted">
                Daily estimates use {city.localCurrency}. Accommodation and
                flights are party totals.
              </p>
              {(["food", "transport"] as const).map((key) => {
                const estimate = fields[key];
                const label = key === "food" ? "Food" : "Local transport";
                return (
                  fields.categories.includes(
                    key === "food" ? "food" : "local_transport",
                  ) && (
                    <fieldset className="estimate" key={key}>
                      <legend>{label} per day</legend>
                      <div className="field-grid">
                        {(["low", "high"] as const).map((bound) => (
                          <label className="field" key={bound}>
                            {bound === "low" ? "Low" : "High"} (
                            {estimate.currency})
                            <input
                              aria-label={`${label} ${bound} estimate`}
                              inputMode="decimal"
                              value={estimate[bound]}
                              {...invalid(key)}
                              onChange={(event) =>
                                update(key, {
                                  ...estimate,
                                  [bound]: event.target.value,
                                })
                              }
                            />
                          </label>
                        ))}
                      </div>
                      <label className="field">
                        Estimate basis
                        <select
                          value={estimate.per}
                          onChange={(event) =>
                            update(key, {
                              ...estimate,
                              per: event.target.value as typeof estimate.per,
                            })
                          }
                        >
                          <option value="person">Per person</option>
                          <option value="party">Whole party</option>
                        </select>
                      </label>
                      {error(key)}
                    </fieldset>
                  )
                );
              })}
              {(["lodging", "flights"] as const).map(
                (key) =>
                  fields.categories.includes(key) && (
                    <div className="field-grid" key={key}>
                      <label className="field">
                        {categoryLabels[key]} total
                        <input
                          inputMode="decimal"
                          value={fields[key].amount}
                          {...invalid(key)}
                          onChange={(event) =>
                            update(key, {
                              ...fields[key],
                              amount: event.target.value,
                            })
                          }
                        />
                        {error(key)}
                      </label>
                      <label className="field">
                        {categoryLabels[key]} currency
                        <select
                          value={fields[key].currency}
                          onChange={(event) =>
                            update(key, {
                              ...fields[key],
                              currency: currencySchema.parse(
                                event.target.value,
                              ),
                            })
                          }
                        >
                          <CurrencyOptions />
                        </select>
                      </label>
                    </div>
                  ),
              )}
            </details>
          </fieldset>
          <details className="preferences">
            <summary>Weather preferences</summary>
            <label className="option">
              <input
                type="checkbox"
                checked={fields.rain}
                onChange={(event) => update("rain", event.target.checked)}
              />
              Prefer indoor visits in rain
            </label>
            <label className="field">
              Preferred setting
              <select
                value={fields.setting}
                onChange={(event) =>
                  update("setting", event.target.value as TripFields["setting"])
                }
              >
                <option value="">Any setting</option>
                <option value="indoor">Indoors</option>
                <option value="outdoor">Outdoors</option>
              </select>
            </label>
          </details>
          <div className="execution-settings">
            <label className="field">
              Planning mode
              <select
                value={mode}
                onChange={(event) => setMode(event.target.value as Mode)}
              >
                <option value="guest">Rule-based planning</option>
                <option value="simulated">Simulated agent workflow</option>
                {liveAgentUrl && <option value="live">Live AI agents</option>}
              </select>
            </label>
            {mode === "live" && (
              <p className="small muted">
                Sends these trip settings to an AI model on Groq, through
                Supabase. A shared daily limit applies.
              </p>
            )}
            {mode !== "simulated" ? (
              <label className="option small">
                <input
                  type="checkbox"
                  checked={publicData}
                  onChange={(event) => setPublicData(event.target.checked)}
                />
                Request public weather and FX
              </label>
            ) : (
              <>
                <p className="small muted">
                  Local fixtures exercise LangGraph. No model calls.
                </p>
                <label className="field">
                  Simulated scenario
                  <select
                    value={scenario}
                    onChange={(event) =>
                      setScenario(event.target.value as Scenario)
                    }
                  >
                    <option value="standard">Standard workflow</option>
                    <option value="clarification">Request clarification</option>
                    <option value="fallback">
                      Reject agent draft and recover
                    </option>
                  </select>
                </label>
              </>
            )}
          </div>
          {Object.keys(errors).length > 0 && (
            <p className="field-error" role="alert" tabIndex={-1}>
              {errors.form ?? "Check the highlighted trip fields."}
            </p>
          )}
          <button type="submit" className="primary stretch">
            {planning
              ? "Planning…"
              : continuing
                ? "Continue simulation"
                : hasReview
                  ? "Regenerate trip"
                  : mode === "guest"
                    ? "Build itinerary"
                    : mode === "live"
                      ? "Plan with AI"
                      : "Run simulation"}
          </button>
          {hasReview && (
            <button
              type="button"
              className="stretch"
              disabled={!canApply}
              onClick={onApply}
            >
              Apply changes to current schedule
            </button>
          )}
        </fieldset>
        {planning && (
          <button
            type="button"
            className="stretch cancel-run"
            onClick={onCancel}
          >
            Cancel run
          </button>
        )}
      </form>
    </section>
  );
}
