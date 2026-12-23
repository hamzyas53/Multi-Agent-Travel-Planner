import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
// Preload the lazy LangGraph module so its first load does not count against a test timeout.
import "../../src/agents/graph";
import { BudgetPanel } from "../../src/app/PlanDetails";
import { parseTripFields, tripPresets } from "../../src/app/trip-form";
import { createWorkflow } from "../../src/app/workflow";
import { planGuest } from "../../src/planner/guest";
import {
  applyConstraints,
  approveReview,
  editActivity,
  regenerateDay,
  reviewRun,
  swapOptions,
} from "../../src/planner/revision";
import { failure } from "../../src/schemas/errors";
import type { RunEvent } from "../../src/schemas/run";
import {
  importItinerary,
  itineraryDocument,
  maxDocumentBytes,
  restoreDocument,
} from "../../src/storage/exchange";
import { listLocal, saveApproved } from "../../src/storage/local";
import { guestExample } from "../../src/app/guest";
import { searchPlaces } from "../../src/tools/catalog";
import { guestTrip } from "../fixtures/guest";

const offline = {
  getWeather: () => failure("unavailable_data"),
  getFxRate: () => failure("unavailable_data"),
};

it("rejects instruction-like catalog text attached to a canonical attraction ID", async () => {
  const result = await planGuest(guestExample, {
    ...offline,
    searchPlaces(args) {
      const catalog = searchPlaces(args);
      if (!catalog.ok) return catalog;
      return {
        ok: true,
        data: [{ ...catalog.data[0], name: "SYNTHETIC_INSTRUCTION_MARKER" }],
      };
    },
  });
  if (!("state" in result)) throw new Error("Expected a confirmed trip.");
  expect(result.status).toBe("partial");
  expect(result.state.evidence.places).toEqual([]);
  expect(result.events).toContainEqual(
    expect.objectContaining({
      tool: "search_places",
      status: "failed",
      errorCode: "invalid_response",
    }),
  );
  expect(JSON.stringify(result.events)).not.toContain(
    "SYNTHETIC_INSTRUCTION_MARKER",
  );
});

it("withholds approval when valid daily estimates overflow in aggregate", async () => {
  const request = guestTrip();
  const max = Number.MAX_SAFE_INTEGER;
  request.constraints.budget.dailyFoodEstimate = {
    lowMinorUnits: max - 1,
    highMinorUnits: max,
    currency: "EUR",
    per: "party",
  };
  const result = await planGuest(request, offline);
  if (!("state" in result)) throw new Error("Expected a confirmed trip.");
  expect(result.state.validation).toMatchObject({
    status: "failed",
    issues: expect.arrayContaining([
      expect.objectContaining({ code: "budget_mismatch" }),
    ]),
  });
  const review = reviewRun(result.state);
  expect(review).toBeDefined();
  expect(approveReview(review!)).toBeUndefined();
});

async function paris() {
  const result = await planGuest(guestExample, offline);
  if (!("state" in result)) throw new Error("Expected a guest itinerary");
  const review = reviewRun(result.state);
  if (!review) throw new Error("Expected a review");
  return review;
}

function file(value: unknown) {
  const text = JSON.stringify(value);
  return {
    size: new TextEncoder().encode(text).length,
    text: async () => text,
  };
}

describe("trip configuration", () => {
  it("accepts each preset and validates field-specific inconsistent inputs", () => {
    for (const preset of Object.values(tripPresets)) {
      expect(parseTripFields(preset)).toHaveProperty(
        "trip.cityId",
        preset.cityId,
      );
    }
    expect(
      parseTripFields({
        ...tripPresets.paris,
        partySize: "7",
        amount: "a",
        categories: [],
        endDate: "2028-01-01",
      }),
    ).toEqual({
      errors: {
        partySize: expect.any(String),
        amount: expect.any(String),
        categories: expect.any(String),
        endDate: expect.any(String),
      },
    });
    expect(
      parseTripFields({
        ...tripPresets.paris,
        schedule: "duration",
        days: "3",
      }),
    ).toHaveProperty("trip.dates.endDate", "2027-04-14");
  });
});

describe("review lifecycle", () => {
  it("requires a complete budget and schedule, revokes approval after removal and rebuilds just the affected day", async () => {
    const initial = await paris();
    const approved = approveReview(initial)!;
    expect(approved.revision.approval).toMatchObject({
      status: "approved",
      revision: 1,
    });
    const [day, other] = approved.revision.draft.days;
    const removed = editActivity(approved, day!.date, 0, { kind: "remove" })!;
    expect(removed.revision).toMatchObject({
      revision: 2,
      approval: { status: "pending" },
    });
    expect(removed.budget?.status).toBe("incomplete");
    expect(removed.validation.issues).toContainEqual(
      expect.objectContaining({ code: "incomplete_schedule" }),
    );
    expect(approveReview(removed)).toBeUndefined();
    const rebuilt = regenerateDay(removed, day!.date)!;
    expect(rebuilt).toMatchObject({
      complete: true,
      revision: { revision: 3, approval: { status: "pending" } },
    });
    expect(rebuilt.revision.draft.days[1]).toEqual(other);
    expect(regenerateDay(removed, "2027-06-01")).toBeUndefined();
  });

  it("grounds swaps, reschedules reordered visits and recalculates changed constraints", async () => {
    const review = await paris();
    const { date, slots } = review.revision.draft.days[0]!;
    const target = swapOptions(review, slots[0]!).find(
      ({ id }) => id === slots[0]!.alternativePlaceId,
    )!;
    expect(
      editActivity(review, date, 0, { kind: "swap", placeId: "Q999999999" }),
    ).toBeUndefined();
    const swapped = editActivity(review, date, 0, {
      kind: "swap",
      placeId: target.id,
    })!;
    expect(swapped.revision.draft.days[0]!.slots[0]).toMatchObject({
      placeId: target.id,
      cost: target.admission,
    });
    const constraints = structuredClone(review.revision.constraints);
    constraints.budget.limit.minorUnits = 1;
    const tightened = applyConstraints(review, constraints)!;
    expect(tightened.validation.status).toBe("failed");
    expect(tightened.budget?.status).toBe("over_budget");
    expect(approveReview(tightened)).toBeUndefined();

    const parsed = parseTripFields(tripPresets.budapest);
    if (!("trip" in parsed)) throw new Error("Expected valid preset");
    const result = await planGuest(parsed.request, offline);
    if (!("state" in result)) throw new Error("Expected a guest itinerary");
    const balanced = reviewRun(result.state)!;
    const first = balanced.revision.draft.days[0]!;
    const moved = editActivity(balanced, first.date, 0, {
      kind: "move",
      offset: 1,
    })!;
    expect(
      moved.revision.draft.days[0]!.slots.map(({ placeId }) => placeId),
    ).toEqual(first.slots.map(({ placeId }) => placeId).reverse());
    expect(moved.validation.status).toBe("passed");
  });

  it("renders authoritative budget amounts and explicit exclusions", async () => {
    const { budget, evidence, revision } = await paris();
    const html = renderToStaticMarkup(
      createElement(BudgetPanel, {
        trip: revision.constraints,
        budget,
        evidence,
      }),
    );
    expect(html).toContain("€76.00–€128.00");
    expect(html).toContain("Estimated total · within budget");
    expect(html).toContain("Accommodation, Flights");
  });
});

describe("JSON and storage boundaries", () => {
  it("round-trips local approval, imports a distinct pending draft and recomputes the budget", async () => {
    const approved = approveReview(await paris())!;
    const document = itineraryDocument(approved);
    expect(restoreDocument(document).revision.approval.status).toBe("approved");
    const imported = await importItinerary(file(document));
    expect(imported.revision.tripId).not.toBe(approved.revision.tripId);
    expect(imported.revision.approval.status).toBe("pending");
    expect(imported.budget).toEqual(approved.budget);
  });

  it("rejects oversized, unsupported, malformed and tampered documents without accepting their costs", async () => {
    const document = itineraryDocument(await paris());
    await expect(
      importItinerary({ size: maxDocumentBytes + 1, text: async () => "" }),
    ).rejects.toThrow("256 KiB");
    await expect(
      importItinerary({ size: 1, text: async () => "{" }),
    ).rejects.toThrow("valid JSON");
    await expect(
      importItinerary(file({ ...document, schemaVersion: 2 })),
    ).rejects.toThrow("version 1");
    await expect(
      importItinerary(
        file({
          ...document,
          evidence: { ...document.evidence, placeIds: ["Q999999999"] },
        }),
      ),
    ).rejects.toThrow("catalog");
    const slot = document.itinerary.draft.days[0]!.slots[0]!;
    if (slot.cost.status !== "known")
      throw new Error("Expected sourced admission");
    slot.cost.amount.minorUnits++;
    await expect(importItinerary(file(document))).rejects.toThrow(
      "invalid dates, activities, evidence, or costs",
    );
  });

  it("rejects a missing IndexedDB environment", async () => {
    await expect(listLocal()).rejects.toThrow("IndexedDB is unavailable");
  });

  it("refuses to save an approved-looking revision with a changed hard budget", async () => {
    const approved = approveReview(await paris());
    if (!approved) throw new Error("Expected an approved fixture.");
    approved.revision.constraints.budget.limit.minorUnits = 1;
    approved.budget = undefined;
    await expect(saveApproved(approved)).rejects.toThrow(
      /only complete, approved/iu,
    );
  });
});

describe("workspace execution adapter", () => {
  it("publishes only actual graph events through clarification and resumption", async () => {
    const workflow = createWorkflow();
    const signal = new AbortController().signal;
    const observed: RunEvent[] = [];
    const result = await workflow.run(
      guestExample,
      "simulated",
      "clarification",
      false,
      signal,
      (event) => observed.push(event),
    );
    expect(result.status).toBe("awaiting_clarification");
    expect(observed).toEqual(result.events);
    const resumed = await workflow.run(
      guestExample,
      "simulated",
      "clarification",
      false,
      signal,
      () => {},
    );
    expect(resumed.status).toBe("awaiting_review");
  });

  it("routes rejected simulated replies through the existing fallback", async () => {
    const result = await createWorkflow().run(
      guestExample,
      "simulated",
      "fallback",
      false,
      new AbortController().signal,
      () => {},
    );
    expect(result.status).toBe("awaiting_review");
    expect(result.events).toContainEqual(
      expect.objectContaining({ step: "fallback", status: "succeeded" }),
    );
  });

  it("aborts guest planning during an outstanding tool and ignores its late result", async () => {
    const abort = new AbortController();
    const observed: RunEvent[] = [];
    const promise = planGuest(
      guestExample,
      {
        getWeather: async () => new Promise(() => {}),
      },
      {
        signal: abort.signal,
        onEvent: (event) => {
          observed.push(event);
          if (event.tool === "get_weather" && event.status === "started")
            abort.abort();
        },
      },
    );
    await expect(promise).rejects.toMatchObject({ name: "AbortError" });
    expect(observed.find(({ step }) => step === "itinerary")).toBeUndefined();
  });
});
