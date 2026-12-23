import type { MonitoringRecord } from "../schemas/run";
import { agentStepResultSchema, type agentStepSchema } from "./live-contract";
import type { AgentRoles } from "./simulated-fixtures";
import type { z } from "zod";

/** Agent roles answered by the hosted model. The graph still checks every reply. */
export function createLiveAgents(url: string) {
  let usage: MonitoringRecord["usage"] = null;

  async function ask(
    step: z.input<typeof agentStepSchema>,
    signal: AbortSignal,
  ) {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(step),
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(28_000)]),
    });
    if (!response.ok) throw new Error(`Live AI returned ${response.status}`);
    const result = agentStepResultSchema.parse(await response.json());
    const add = (total: number | null, next: number | null) =>
      total === null || next === null ? null : total + next;
    usage = {
      modelId: result.model,
      promptVersion: "v4",
      inputTokens: add(usage?.inputTokens ?? 0, result.usage.inputTokens),
      outputTokens: add(usage?.outputTokens ?? 0, result.usage.outputTokens),
    };
    return result.reply;
  }

  const agents: AgentRoles = {
    coordinator: ({ trip, remainingDataCalls }, signal) =>
      ask({ role: "coordinator", trip, remainingDataCalls }, signal),
    itinerary: (input, signal) =>
      ask(
        {
          role: "itinerary",
          operation: input.operation,
          trip: input.trip,
          placeIds: input.evidence.places.map(({ id }) => id),
          forecast: (input.evidence.weather?.days ?? []).flatMap((day) =>
            day.status === "available"
              ? [
                  {
                    date: day.date,
                    lowCelsius: day.lowCelsius,
                    highCelsius: day.highCelsius,
                    precipitationProbabilityPercent:
                      day.precipitationProbabilityPercent,
                  },
                ]
              : [],
          ),
          fxPairs: input.evidence.fx.flatMap(({ status, base, quote }) =>
            status === "available" ? [{ base, quote }] : [],
          ),
          issues:
            input.operation === "repair"
              ? input.issues
                  .slice(0, 40)
                  .map(({ code, date, placeId }) => ({ code, date, placeId }))
              : [],
          ...(input.operation === "repair" &&
            input.proposal && { proposal: input.proposal }),
        },
        signal,
      ),
  };
  return { agents, usage: () => usage };
}
