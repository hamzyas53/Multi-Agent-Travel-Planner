import { expect, it } from "vitest";
import plannerSpec from "../../docs/prompts/planner-v1.md?raw";
import itinerarySpec from "../../docs/prompts/itinerary-v1.md?raw";
import repairSpec from "../../docs/prompts/repair-v1.md?raw";
import {
  coordinatorResponseSchema,
  itineraryResponseSchema,
  repairResponseSchema,
} from "../../src/schemas/planner";

it.each([
  ["planner_v1", plannerSpec, coordinatorResponseSchema, 3],
  ["itinerary_v1", itinerarySpec, itineraryResponseSchema, 1],
  ["repair_v1", repairSpec, repairResponseSchema, 1],
] as const)(
  "validates the JSON examples in %s against the role schema",
  (_version, spec, schema, count) => {
    const blocks = [
      ...spec.matchAll(/^\x60\x60\x60json\s*\r?\n([\s\S]*?)^\x60\x60\x60/gm),
    ];
    expect(blocks).toHaveLength(count);
    for (const [, example] of blocks)
      expect(schema.safeParse(JSON.parse(example!)).success).toBe(true);
  },
);
