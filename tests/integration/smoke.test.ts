import { describe, expect, it } from "vitest";
import { sampleTrip } from "../../src/agents/fixtures";
import { runGraphSmoke } from "../../src/agents/graph-smoke";
import { validateSample } from "../../src/app/smoke";

describe("local browser graph smoke", () => {
  it("runs one simulated coordinator and selects a tool without executing it", async () => {
    const trip = await runGraphSmoke(sampleTrip);
    expect(trip.mode).toBe("simulated");
    expect(trip.counters).toEqual({
      steps: 1,
      agentAttempts: 1,
      toolExecutions: 0,
      repairs: 0,
    });
    expect(trip.selectedOperations).toHaveLength(1);
    expect(trip.selectedOperations[0]).toMatchObject({
      name: "search_places",
      args: { cityId: "athens" },
    });
    expect(trip.candidate).toBeUndefined();
    expect(trip.approval.status).toBe("pending");
    expect(trip.evidence).toEqual({ places: [], weather: null, fx: [] });
  });

  it("returns clarification without selecting a tool for duration-only requests", async () => {
    const trip = await runGraphSmoke({
      ...sampleTrip,
      constraints: {
        ...sampleTrip.constraints,
        schedule: { kind: "duration", days: 3 },
      },
    });
    expect(trip.clarification).toMatchObject({
      status: "required",
      fields: ["dates"],
    });
    expect(trip.selectedOperations).toEqual([]);
  });

  it("reports valid, schema-invalid and malformed JSON through the shell boundary", async () => {
    await expect(
      validateSample(JSON.stringify(sampleTrip)),
    ).resolves.toMatchObject({ status: "validated" });
    await expect(validateSample("{")).resolves.toMatchObject({
      status: "invalid",
      message: "Enter valid JSON.",
    });
    await expect(
      validateSample(
        JSON.stringify({
          ...sampleTrip,
          constraints: { ...sampleTrip.constraints, cityId: "london" },
        }),
      ),
    ).resolves.toMatchObject({
      status: "invalid",
      message: expect.stringContaining("Choose Istanbul"),
    });
    await expect(
      validateSample(
        JSON.stringify({
          ...sampleTrip,
          constraints: { ...sampleTrip.constraints, cityId: undefined },
        }),
      ),
    ).resolves.toMatchObject({
      status: "invalid",
      message: "Check the trip request and try again.",
    });
  });
});
