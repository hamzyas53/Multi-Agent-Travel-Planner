import { Annotation, END, START, StateGraph } from "@langchain/langgraph/web";
import { z } from "zod";

const scenario = z.enum(["valid", "repair", "fallback"]);
const stateSchema = z.strictObject({
  scenario,
  trace: z.array(z.string()),
  candidates: z.array(z.string()),
  selected: z.string().nullable(),
  repairs: z.number().int().min(0).max(1),
});
type TripState = z.infer<typeof stateSchema>;

const state = Annotation.Root({
  scenario: Annotation<TripState["scenario"]>(),
  trace: Annotation<string[]>(),
  candidates: Annotation<string[]>(),
  selected: Annotation<string | null>(),
  repairs: Annotation<number>(),
});

const workflow = new StateGraph(state)
  .addNode("coordinator", () => ({ trace: ["coordinator"] }))
  .addNode("tool", ({ trace }) => ({
    trace: [...trace, "tool"],
    candidates: ["synthetic-museum"],
  }))
  .addNode("itinerary", ({ scenario, repairs, trace, candidates }) => ({
    trace: [...trace, "itinerary"],
    selected: scenario === "valid" || (scenario === "repair" && repairs === 1)
      ? candidates[0]
      : "unknown",
  }))
  .addNode("repair", ({ trace }) => ({ trace: [...trace, "repair"], repairs: 1 }))
  .addNode("guest", ({ trace, candidates }) => ({
    trace: [...trace, "guest"],
    selected: candidates[0],
  }))
  .addConditionalEdges(START, ({ trace }) => trace.length ? "itinerary" : "coordinator", [
    "coordinator", "itinerary",
  ])
  .addEdge("coordinator", "tool")
  .addEdge("tool", "itinerary")
  .addConditionalEdges("itinerary", ({ candidates, repairs, selected }) => {
    if (selected && candidates.includes(selected)) return END;
    return repairs === 0 ? "repair" : "guest";
  }, [END, "repair", "guest"])
  .addEdge("repair", "itinerary")
  .addEdge("guest", END);

const checkpoint = workflow.compile({ interruptAfter: ["tool"] });
const complete = workflow.compile();

export async function saveCheckpoint(input: TripState["scenario"]): Promise<string> {
  const { scenario, trace, candidates, selected, repairs } = await checkpoint.invoke({
    scenario: input, trace: [], candidates: [], selected: null, repairs: 0,
  }, { recursionLimit: 8 });
  return JSON.stringify(stateSchema.parse({ scenario, trace, candidates, selected, repairs }));
}

export async function resumeCheckpoint(serialized: string): Promise<TripState> {
  const partial = stateSchema.parse(JSON.parse(serialized));
  if (
    partial.trace.join(",") !== "coordinator,tool" || partial.selected !== null ||
    partial.repairs !== 0 || partial.candidates.join(",") !== "synthetic-museum"
  ) {
    throw new Error("Unexpected checkpoint");
  }
  return stateSchema.parse(await complete.invoke(partial, { recursionLimit: 8 }));
}
