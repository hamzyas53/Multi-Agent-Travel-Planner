import { isDeepStrictEqual } from "node:util";
import { createSimulatedPlanner } from "../src/agents/graph";
import { planGuest } from "../src/planner/guest";
import { latencyStats } from "../src/planner/monitoring";
import { validateItinerary } from "../src/planner/validate";
import { itineraryDraftSchema } from "../src/schemas/itinerary";
import {
  runEventSchema,
  simulatedStateSchema,
  tripStateSchema,
} from "../src/schemas/run";
import { tripDays } from "../src/schemas/trip";
import { getCatalogPlace, matchesCatalogPlace } from "../src/tools/catalog";
import type { Scenario } from "./cases";
import { fixtureAgents, fixtureTools } from "./fixtures";

export const modes = ["guest", "simulated"] as const;
export type Mode = (typeof modes)[number];

export async function score(scenario: Scenario, mode: Mode) {
  const { expected, fixture, input } = scenario;
  const { tools, requests } = fixtureTools(scenario);
  const start = performance.now();
  const run = await (
    mode === "guest"
      ? planGuest(input, tools)
      : createSimulatedPlanner({
          tools,
          agents: fixtureAgents(fixture.agent),
        }).run(input)
  ).catch(() => undefined);
  const durationMs = performance.now() - start;
  const state = run && "state" in run ? run.state : undefined;
  const { candidate, confirmedTrip, evidence, budget, validation } =
    state ?? {};
  const events =
    run?.events.filter((event) => event.status !== "started") ?? [];
  const clarification =
    run && "clarification" in run ? run.clarification : state?.clarification;
  const clarified =
    clarification?.status === "required" ? clarification : undefined;
  const inputEvent = events.find(
    (event) => event.step === "input" && event.status === "succeeded",
  );
  const reason =
    (inputEvent?.status === "succeeded" ? inputEvent.reason : undefined) ??
    (run && "reason" in run ? run.reason : undefined);
  const expectedTrip = expected.trip;
  const confirmedInput =
    expectedTrip && confirmedTrip
      ? confirmedTrip.cityId === expectedTrip.cityId &&
        isDeepStrictEqual(confirmedTrip.dates, expectedTrip.dates) &&
        confirmedTrip.partySize === expectedTrip.partySize &&
        isDeepStrictEqual(
          confirmedTrip.preferences,
          input.constraints.preferences,
        ) &&
        isDeepStrictEqual(confirmedTrip.budget, input.constraints.budget)
      : !expectedTrip && !confirmedTrip;
  const clarificationMatch = expected.clarification
    ? Boolean(
        clarified?.fields.includes(expected.clarification.field) &&
        reason === expected.clarification.reason,
      )
    : null;

  const envelopeValid =
    runEventSchema.array().safeParse(run?.events).success &&
    (state
      ? (state.mode === "guest"
          ? tripStateSchema
          : simulatedStateSchema
        ).safeParse(state).success
      : Boolean(clarified));
  const acquired = Array.from(
    new Set(events.flatMap(({ tool }) => (tool ? [tool] : []))),
  );
  const toolCount =
    state?.counters.toolExecutions ??
    (run && "summary" in run ? run.summary.counters.toolExecutions : 0);
  const executionCountMatches =
    toolCount ===
    events.filter(
      (event) =>
        event.tool &&
        !(event.status === "succeeded" && event.outcome === "cached"),
    ).length;
  const fxOperation = state?.toolResults.find(
    ({ name }) => name === "get_fx_rate",
  );
  const selected =
    state?.selectedOperations.map(({ name }) => name).sort() ?? [];
  const expectedSelected = expected.tools
    .filter(
      (name) =>
        name === "search_places" ||
        name === "get_weather" ||
        name === "get_fx_rate",
    )
    .sort();
  const toolSelection =
    isDeepStrictEqual([...acquired].sort(), [...expected.tools].sort()) &&
    isDeepStrictEqual(selected, expectedSelected) &&
    isDeepStrictEqual(fxOperation?.args, expected.fxPair) &&
    requests.fx === Number(Boolean(expected.fxPair)) &&
    requests.weather ===
      Number(
        Boolean(expected.forecast && expected.forecast !== "outside_coverage"),
      ) &&
    executionCountMatches &&
    toolCount <= 6;

  const dates = expectedTrip ? tripDays(expectedTrip.dates) : [];
  const weatherDays = evidence?.weather?.days ?? [];
  const correctForecastDays = weatherDays.filter((day) => {
    if (!dates.includes(day.date)) return false;
    if (expected.forecast === "outside_coverage")
      return day.status === "unavailable" && day.reason === "outside_coverage";
    if (
      expected.forecast === "unavailable" ||
      expected.forecast === "invalid_response"
    )
      return (
        day.status === "unavailable" && day.reason === "source_unavailable"
      );
    return (
      day.status === "available" &&
      day.lowCelsius === 11 &&
      day.highCelsius === 17 &&
      day.precipitationProbabilityPercent ===
        (expected.forecast === "rain" ? 85 : 10)
    );
  }).length;
  const outsideForecastDays =
    expected.forecast === "outside_coverage" ? dates.length : 0;
  const fxGrounded = (evidence?.fx ?? []).filter(
    (rate) =>
      rate.base === expected.fxPair?.base &&
      rate.quote === expected.fxPair.quote &&
      (fixture.fx === "unavailable"
        ? rate.status === "unavailable"
        : rate.status === "available" &&
          rate.rate === "2.5" &&
          rate.asOf === "2027-04-12"),
  ).length;
  const forecastLabelCorrect =
    !expected.forecast || correctForecastDays === dates.length;
  const slots = candidate?.days.flatMap(({ slots }) => slots) ?? [];
  const places = new Map(evidence?.places.map((place) => [place.id, place]));
  const ids = slots.flatMap(({ placeId, alternativePlaceId }) =>
    alternativePlaceId ? [placeId, alternativePlaceId] : [placeId],
  );
  const correctIds = ids.filter((id) => {
    const place = places.get(id);
    return (
      place?.cityId === expectedTrip?.cityId &&
      place !== undefined &&
      matchesCatalogPlace(place)
    );
  }).length;
  const correctCosts = slots.filter(({ placeId, cost }) =>
    isDeepStrictEqual(cost, getCatalogPlace(placeId)?.admission),
  ).length;
  const factCount =
    ids.length + slots.length + weatherDays.length + (evidence?.fx.length ?? 0);
  const unsupportedFacts =
    factCount - correctIds - correctCosts - correctForecastDays - fxGrounded;
  const rainApplied =
    expected.forecast === "rain"
      ? slots.some(({ placeId }) => places.get(placeId)?.setting === "indoor")
      : null;

  const recomputed =
    candidate && confirmedTrip && evidence
      ? validateItinerary(candidate, confirmedTrip, evidence, budget)
      : undefined;
  const scheduleValid =
    candidate && expectedTrip
      ? candidate.cityId === expectedTrip.cityId &&
        isDeepStrictEqual(
          candidate.days.map(({ date }) => date),
          dates,
        ) &&
        candidate.days.every(({ slots }) =>
          slots.every(
            (slot, index) =>
              slot.startTime < slot.endTime &&
              (index === 0 || slots[index - 1]!.endTime <= slot.startTime),
          ),
        )
      : null;
  const scheduleComplete = Boolean(
    candidate &&
    expectedTrip &&
    scheduleValid &&
    candidate.days.every(
      ({ slots }) => slots.length === expectedTrip.slotsPerDay,
    ),
  );
  const accepted =
    (run && "status" in run && run.status === "validated") ||
    (state?.mode === "simulated" &&
      "status" in state &&
      state.status === "awaiting_review");
  const hardPassed = candidate
    ? recomputed?.validation.status === "passed"
    : null;
  const acceptedValid = accepted
    ? Boolean(
        envelopeValid &&
        scheduleComplete &&
        hardPassed &&
        budget?.status === "within_budget",
      )
    : null;
  const budgetRange =
    budget?.status === "incomplete"
      ? budget.knownSubtotalRange
      : budget?.estimatedTotal;
  const budgetAccurate = expected.budget
    ? budget?.status === expected.budget.status &&
      budgetRange?.currency === expectedTrip?.currency &&
      budgetRange?.lowMinorUnits === expected.budget.lowMinorUnits &&
      budgetRange?.highMinorUnits === expected.budget.highMinorUnits &&
      (budget?.status === "incomplete" ||
        !budget ||
        !expectedTrip ||
        (budget.remaining?.lowMinorUnits ===
          Math.max(
            0,
            expectedTrip.limitMinorUnits - budget.estimatedTotal.highMinorUnits,
          ) &&
          budget.remaining?.highMinorUnits ===
            Math.max(
              0,
              expectedTrip.limitMinorUnits -
                budget.estimatedTotal.lowMinorUnits,
            ) &&
          budget.overage?.lowMinorUnits ===
            Math.max(
              0,
              budget.estimatedTotal.lowMinorUnits -
                expectedTrip.limitMinorUnits,
            ) &&
          budget.overage?.highMinorUnits ===
            Math.max(
              0,
              budget.estimatedTotal.highMinorUnits -
                expectedTrip.limitMinorUnits,
            )))
    : null;
  const repairCount = state?.counters.repairs ?? 0;
  const agentInvocations = state?.counters.agentAttempts ?? 0;
  const fallbackUsed =
    state?.mode === "simulated" &&
    "fallbackReason" in state &&
    Boolean(state.fallbackReason);
  const repairSucceeded = repairCount
    ? Boolean(acceptedValid && !fallbackUsed)
    : null;
  const recoveryCorrect =
    mode === "simulated" && expected.recovery
      ? expected.recovery === "repair"
        ? repairCount === 1 && repairSucceeded === true
        : repairCount === 1 && fallbackUsed && acceptedValid === true
      : null;
  const firstReplies = events.filter(
    ({ promptVersion }) =>
      promptVersion === "planner_v1" || promptVersion === "itinerary_v1",
  );
  const firstReplyValid = firstReplies.filter(
    ({ status }) => status === "succeeded",
  ).length;
  const invalidOutput =
    !envelopeValid ||
    acceptedValid === false ||
    (candidate !== undefined &&
      (!itineraryDraftSchema.safeParse(candidate).success ||
        !scheduleValid ||
        correctIds !== ids.length ||
        correctCosts !== slots.length ||
        (hardPassed === false && budget?.status !== "over_budget")));
  const classification = !run
    ? "unexpected_failure"
    : invalidOutput
      ? "invalid_output"
      : accepted
        ? "complete"
        : clarified
          ? reason === "unsupported_destination"
            ? "rejected"
            : "clarification"
          : validation?.issues.some(({ code }) => code === "budget_exceeded") &&
              budget?.status === "over_budget"
            ? "rejected"
            : candidate && hardPassed
              ? "partial"
              : "unexpected_failure";
  return {
    id: scenario.id,
    category: scenario.category,
    mode,
    expected: expected.outcome,
    classification,
    durationMs,
    confirmedInput,
    toolSelection,
    envelopeValid,
    acceptedValid,
    hardPassed,
    scheduleValid,
    scheduleComplete,
    budgetAccurate,
    clarificationMatch,
    repairSucceeded,
    recoveryCorrect,
    recoveryExpected: expected.recovery,
    forecastLabelCorrect,
    outsideForecastDays,
    correctOutsideDays: outsideForecastDays ? correctForecastDays : 0,
    rainApplied,
    ids: ids.length,
    correctIds,
    factCount,
    unsupportedFacts,
    toolCount,
    agentInvocations,
    repairCount,
    firstReplies: firstReplies.length,
    firstReplyValid,
    fallbackUsed,
    acquired,
    requests,
    budgetStatus: budget?.status ?? null,
    issueCodes: validation?.issues.map(({ code }) => code) ?? [],
  };
}

export type CaseResult = Awaited<ReturnType<typeof score>>;
const rate = (passed: number, total: number) => ({
  passed,
  total,
  percent: total ? (100 * passed) / total : null,
});

export function metrics(rows: CaseResult[]) {
  const check = (field: keyof CaseResult) =>
    rate(
      rows.filter((row) => row[field] === true).length,
      rows.filter((row) => typeof row[field] === "boolean").length,
    );
  const sum = (
    field:
      | "firstReplyValid"
      | "firstReplies"
      | "correctOutsideDays"
      | "outsideForecastDays"
      | "correctIds"
      | "ids"
      | "unsupportedFacts"
      | "factCount"
      | "agentInvocations"
      | "toolCount",
  ) => rows.reduce((total, row) => total + row[field], 0);
  const feasible = rows.filter((row) => row.expected === "complete");
  const categories = [...new Set(rows.map(({ category }) => category))];
  return {
    pairedCases: rows.length,
    feasibleCompletion: rate(
      feasible.filter(({ classification }) => classification === "complete")
        .length,
      feasible.length,
    ),
    outputSchema: check("envelopeValid"),
    firstPassAgentSchema: rate(sum("firstReplyValid"), sum("firstReplies")),
    toolSelection: check("toolSelection"),
    inputInterpretation: check("confirmedInput"),
    acceptedHardConstraints: check("acceptedValid"),
    allCandidateHardConstraints: check("hardPassed"),
    attractionIds: rate(sum("correctIds"), sum("ids")),
    unsupportedStructuredFacts: rate(sum("unsupportedFacts"), sum("factCount")),
    budgetAccuracy: check("budgetAccurate"),
    outsideForecastLabeling: rate(
      sum("correctOutsideDays"),
      sum("outsideForecastDays"),
    ),
    clarification: check("clarificationMatch"),
    repair: check("repairSucceeded"),
    fallback: rate(
      rows.filter(
        (row) => row.recoveryExpected === "fallback" && row.recoveryCorrect,
      ).length,
      rows.filter(
        (row) =>
          row.mode === "simulated" && row.recoveryExpected === "fallback",
      ).length,
    ),
    scheduleValidity: check("scheduleValid"),
    rainPreference: check("rainApplied"),
    safeRejection: rate(
      rows.filter(
        (row) =>
          row.expected === "rejected" && row.classification === "rejected",
      ).length,
      rows.filter((row) => row.expected === "rejected").length,
    ),
    outcomes: Object.fromEntries(
      [
        "complete",
        "partial",
        "rejected",
        "clarification",
        "unexpected_failure",
        "invalid_output",
      ].map((kind) => [
        kind,
        rows.filter(({ classification }) => kind === classification).length,
      ]),
    ),
    failureByCategory: Object.fromEntries(
      categories.map((category) => {
        const matching = rows.filter((row) => row.category === category);
        return [
          category,
          rate(
            matching.filter((row) => row.classification !== row.expected)
              .length,
            matching.length,
          ),
        ];
      }),
    ),
    latencyMs: latencyStats(rows.map(({ durationMs }) => durationMs)),
    toolCalls: {
      total: sum("toolCount"),
      ...latencyStats(rows.map(({ toolCount }) => toolCount)),
    },
    simulatedInvocations: {
      total: sum("agentInvocations"),
      ...latencyStats(rows.map(({ agentInvocations }) => agentInvocations)),
    },
  };
}
