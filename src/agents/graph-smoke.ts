import { Annotation, END, START, StateGraph } from "@langchain/langgraph/web";
import { failure } from "../schemas/errors";
import { parseAgentResponse } from "../schemas/planner";
import { tripStateSchema, type TripState } from "../schemas/run";
import { type TripRequest } from "../schemas/trip";
import { coordinatorFixture } from "./fixtures";

const state = Annotation.Root({ trip: Annotation<TripState>() });

const graph = new StateGraph(state)
  .addNode("fixture_coordinator", ({ trip }) => {
    const reply = parseAgentResponse(coordinatorFixture(trip.originalInput));
    const next: TripState = {
      ...trip,
      counters: { ...trip.counters, steps: 1, agentAttempts: 1 },
    };
    if (!reply.ok || reply.data.role !== "coordinator") {
      return { trip: { ...next, failure: failure("invalid_response") } };
    }

    const { decision } = reply.data;
    if (decision.kind === "clarify") {
      return { trip: { ...next, clarification: decision.clarification } };
    }
    return { trip: { ...next, selectedOperations: decision.operations } };
  })
  .addEdge(START, "fixture_coordinator")
  .addEdge("fixture_coordinator", END)
  .compile();

/** Runs one local graph node and returns the validated state. */
export async function runGraphSmoke(request: TripRequest): Promise<TripState> {
  const trip = tripStateSchema.parse({
    runId: crypto.randomUUID(),
    mode: "simulated",
    originalInput: request,
    clarification: { status: "none" },
    selectedOperations: [],
    toolResults: [],
    evidence: { places: [], weather: null, fx: [] },
    revision: 1,
    approval: { status: "pending" },
    counters: { steps: 0, agentAttempts: 0, toolExecutions: 0, repairs: 0 },
  });
  const result = await graph.invoke({ trip }, { recursionLimit: 4 });
  return tripStateSchema.parse(result.trip);
}
