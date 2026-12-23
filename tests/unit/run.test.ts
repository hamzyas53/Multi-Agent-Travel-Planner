import { describe, expect, it } from "vitest";
import {
  errorCodeSchema,
  errorMessage,
  failure,
  failureSchema,
} from "../../src/schemas/errors";
import {
  itineraryDraftSchema,
  itineraryRevisionSchema,
  savedItinerarySchema,
  validationResultSchema,
} from "../../src/schemas/itinerary";
import { parseAgentResponse } from "../../src/schemas/planner";
import {
  monitoringRecordSchema,
  runEventSchema,
  tripStateSchema,
} from "../../src/schemas/run";
import {
  confirmedTrip,
  draft,
  newRun,
  runId,
  sampleTrip,
  timestamp,
} from "../fixtures/trip";

describe("agent response boundaries", () => {
  it("accepts simulated decisions and rejects absent response fields", () => {
    for (const decision of [
      {
        kind: "select_tools",
        operations: [
          {
            name: "search_places",
            args: { cityId: "athens", categories: ["museum"], limit: 10 },
          },
        ],
      },
      {
        kind: "clarify",
        clarification: {
          status: "required",
          fields: ["dates"],
          question: "Which local dates should the trip use?",
        },
      },
    ])
      expect(parseAgentResponse({ role: "coordinator", decision }).ok).toBe(
        true,
      );
    expect(parseAgentResponse({ role: "coordinator" })).toEqual(
      failure("invalid_response"),
    );
  });

  it.each([
    null,
    "synthetic invalid response",
    { role: "unknown" },
    { role: "coordinator", decision: { kind: "select_tools", operations: [] } },
    {
      role: "coordinator",
      decision: {
        kind: "select_tools",
        operations: [{ name: "save_itinerary", args: {} }],
      },
    },
    { role: "itinerary", proposal: draft },
  ])("rejects malformed simulated responses", (value) => {
    expect(parseAgentResponse(value)).toEqual(failure("invalid_response"));
  });

  it("accepts cost-free itinerary and repair proposals", () => {
    const proposal = {
      cityId: "athens",
      explanation: "A synthetic activity.",
      days: [
        {
          date: "2027-04-12",
          slots: [
            {
              placeId: "synthetic-museum",
              startTime: "10:00",
              endTime: "11:00",
            },
          ],
        },
      ],
    };
    expect(parseAgentResponse({ role: "itinerary", proposal }).ok).toBe(true);
    expect(parseAgentResponse({ role: "repair", proposal }).ok).toBe(true);
  });
});

describe("trip state and saved revisions", () => {
  const approval = { status: "approved", revision: 1, at: timestamp } as const;
  const validation = { status: "passed", issues: [] } as const;
  const revision = {
    tripId: runId,
    revision: 1,
    createdAt: timestamp,
    constraints: confirmedTrip,
    draft,
    approval,
  };

  it("accepts bounded state and rejects mismatched candidate cities and execution limits", () => {
    expect(tripStateSchema.parse(newRun)).toEqual(newRun);
    expect(
      tripStateSchema.safeParse({
        ...newRun,
        candidate: { ...draft, cityId: "paris" },
      }).success,
    ).toBe(false);
    for (const counters of [
      { repairs: 2 },
      { agentAttempts: 4 },
      { toolExecutions: 7 },
    ]) {
      expect(
        tripStateSchema.safeParse({
          ...newRun,
          counters: { ...newRun.counters, ...counters },
        }).success,
      ).toBe(false);
    }
  });

  it("requires an approved state to refer to the current validated draft", () => {
    const reviewed = { ...newRun, candidate: draft, validation, approval };
    expect(tripStateSchema.safeParse(reviewed).success).toBe(true);
    expect(
      tripStateSchema.safeParse({ ...reviewed, revision: 2 }).success,
    ).toBe(false);
    expect(
      tripStateSchema.safeParse({ ...reviewed, candidate: undefined }).success,
    ).toBe(false);
    expect(
      tripStateSchema.safeParse({ ...reviewed, failure: failure("cancelled") })
        .success,
    ).toBe(false);
    expect(
      tripStateSchema.safeParse({ ...reviewed, validation: undefined }).success,
    ).toBe(false);
  });

  it("validates slot order and the shape of validation failures", () => {
    const day = draft.days[0]!;
    const reversed = { ...day.slots[0], startTime: "11:00", endTime: "10:00" };
    expect(
      itineraryDraftSchema.safeParse({
        ...draft,
        days: [{ ...day, slots: [reversed] }],
      }).success,
    ).toBe(false);
    expect(
      validationResultSchema.safeParse({ status: "failed", issues: [] })
        .success,
    ).toBe(false);
    expect(
      validationResultSchema.safeParse({
        status: "passed",
        issues: [{ severity: "error", code: "budget_exceeded" }],
      }).success,
    ).toBe(false);
  });

  it("validates the version, approval, city, and validation status at the persistence boundary", () => {
    const saved = { schemaVersion: 1, itinerary: { ...revision, validation } };
    expect(itineraryRevisionSchema.parse(revision)).toEqual(revision);
    expect(
      savedItinerarySchema.parse(JSON.parse(JSON.stringify(saved))),
    ).toEqual(saved);
    expect(
      savedItinerarySchema.safeParse({ ...saved, schemaVersion: 2 }).success,
    ).toBe(false);
    expect(
      savedItinerarySchema.safeParse({
        ...saved,
        itinerary: { ...saved.itinerary, approval: { status: "pending" } },
      }).success,
    ).toBe(false);
    expect(
      savedItinerarySchema.safeParse({
        ...saved,
        itinerary: { ...saved.itinerary, draft: { ...draft, cityId: "paris" } },
      }).success,
    ).toBe(false);
  });
});

describe("normalized failures and events", () => {
  it("uses stable error codes without retaining raw errors", () => {
    for (const code of errorCodeSchema.options) {
      expect(failureSchema.parse(failure(code))).toEqual({
        ok: false,
        error: { code },
      });
      expect(errorMessage(code).length).toBeGreaterThan(0);
    }
    expect(
      failureSchema.safeParse({ ok: true, error: { code: "timeout" } }).success,
    ).toBe(false);
    expect(
      failureSchema.safeParse({ ok: false, error: { code: "unexpected" } })
        .success,
    ).toBe(false);
    expect(
      failureSchema.safeParse({
        ok: false,
        error: { code: "timeout", cause: "raw detail" },
      }).success,
    ).toBe(false);
  });

  it("requires an error code on failed run events and rejects raw trace fields", () => {
    const event = {
      runId,
      mode: "guest",
      step: "tool",
      tool: "get_weather",
      at: timestamp,
      durationMs: 3,
      status: "failed",
    };
    expect(runEventSchema.safeParse(event).success).toBe(false);
    expect(
      runEventSchema.safeParse({ ...event, errorCode: "timeout" }).success,
    ).toBe(true);
    expect(
      runEventSchema.safeParse({
        ...event,
        errorCode: "timeout",
        trace: "raw detail",
      }).success,
    ).toBe(false);
  });

  it("distinguishes absent model usage from zero and rejects raw trip inputs in monitoring", () => {
    const record = {
      schemaVersion: 1,
      runId,
      mode: "simulated",
      revision: 1,
      startedAt: timestamp,
      durationMs: 25,
      counters: newRun.counters,
      outcome: { status: "succeeded" },
      usage: null,
    };
    expect(monitoringRecordSchema.parse(record)).toEqual(record);
    expect(
      monitoringRecordSchema.safeParse({ ...record, originalInput: sampleTrip })
        .success,
    ).toBe(false);
    expect(
      monitoringRecordSchema.safeParse({
        ...record,
        outcome: { status: "partial" },
      }).success,
    ).toBe(false);
  });
});
