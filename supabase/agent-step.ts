import { z } from "zod";
import { possibleFxBases } from "../src/agents/contracts";
import {
  agentStepSchema,
  maxStepBytes,
  type AgentStep,
} from "../src/agents/live-contract";
import { addMinutes, timeWindows, visitKey } from "../src/planner/itinerary";
import {
  forecastHorizonDays,
  type attractionSchema,
} from "../src/schemas/evidence";
import {
  clarificationRequestSchema,
  groundedProposalSchema,
} from "../src/schemas/planner";
import { currencySchema, interestSchema, tripDays } from "../src/schemas/trip";
import { getCatalogPlace, getCity } from "../src/tools/catalog";
import { itineraryPrompt, plannerPrompt, repairPrompt } from "./prompts";

export const model = "openai/gpt-oss-20b";
const groqUrl = "https://api.groq.com/openai/v1/chat/completions";
const allowedOrigins = [
  "https://hamzyas53.github.io",
  "http://127.0.0.1:5173",
  "http://localhost:5173",
];

type Place = z.infer<typeof attractionSchema>;
type Itinerary = Extract<AgentStep, { role: "itinerary" }>;
type Task = {
  name: string;
  prompt: string;
  data: unknown;
  schema: object;
  maxTokens: number;
  toReply: (output: unknown) => unknown;
};
export type Reservation = "reserved" | "quota" | "disabled";

const strings = (values: readonly string[]) => ({
  type: "string",
  enum: values,
});
const list = (items: object) => ({ type: "array", items });
/** Groq strict mode needs every field required and no extra fields. */
const object = (properties: Record<string, object>) => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});

function coordinatorTask({
  trip,
  remainingDataCalls,
}: Extract<AgentStep, { role: "coordinator" }>): Task {
  const city = getCity(trip.cityId);
  const destination = {
    cityId: trip.cityId,
    timeZone: city.timeZone,
    coordinates: city.coordinates,
    localCurrency: city.localCurrency,
  };
  const fields = clarificationRequestSchema.shape.fields.element.options;
  const output = z.strictObject({
    kind: z.enum(["select_tools", "clarify"]),
    clarifyFields: z.array(z.enum(fields)),
    preferredCategories: z.array(interestSchema),
    setting: z.enum(["indoor", "outdoor", "any"]),
    weather: z.boolean(),
    fxBases: z.array(currencySchema),
  });
  return {
    name: "tool_plan",
    prompt: plannerPrompt,
    data: {
      today: new Date().toISOString().slice(0, 10),
      forecastDays: forecastHorizonDays,
      trip,
      localCurrency: city.localCurrency,
      usefulFxBases: [...possibleFxBases(trip, destination)],
      remainingDataCalls,
    },
    schema: object({
      kind: strings(["select_tools", "clarify"]),
      clarifyFields: list(strings(fields)),
      preferredCategories: list(strings(interestSchema.options)),
      setting: strings(["indoor", "outdoor", "any"]),
      weather: { type: "boolean" },
      fxBases: list(strings(currencySchema.options)),
    }),
    maxTokens: 1000,
    toReply(raw) {
      const parsed = output.safeParse(raw);
      if (!parsed.success) return null;
      const plan = parsed.data;
      return {
        role: "coordinator",
        decision:
          plan.kind === "clarify"
            ? {
                kind: "clarify",
                clarification: {
                  status: "required",
                  fields: plan.clarifyFields,
                  question: "Confirm the requested trip fields.",
                },
              }
            : {
                kind: "select_tools",
                operations: [
                  {
                    name: "search_places",
                    args: {
                      cityId: trip.cityId,
                      categories: [],
                      preferredCategories: [
                        ...new Set(plan.preferredCategories),
                      ],
                      ...(plan.setting !== "any" && { setting: plan.setting }),
                      limit: 30,
                    },
                  },
                  ...(plan.weather
                    ? [
                        {
                          name: "get_weather",
                          args: {
                            cityId: trip.cityId,
                            dates: trip.dates,
                            coordinates: city.coordinates,
                          },
                        },
                      ]
                    : []),
                  ...[...new Set(plan.fxBases)].map((base) => ({
                    name: "get_fx_rate",
                    args: { base, quote: trip.budget.limit.currency },
                  })),
                ],
              },
      };
    },
  };
}

function admission({ admission: cost }: Place) {
  if (cost.status === "unknown") return "unknown";
  const high =
    cost.status === "known" ? cost.amount.minorUnits : cost.highMinorUnits;
  const { currency } = cost.status === "known" ? cost.amount : cost;
  return high === 0
    ? "free"
    : `up to ${currency} ${high / 100} per ${cost.per}`;
}

/** Groups of listed places that the validator counts as one visit. */
function sameSite(ids: string[]) {
  const groups = new Map<string, string[]>();
  for (const id of ids)
    groups.set(visitKey(id), [...(groups.get(visitKey(id)) ?? []), id]);
  return [...groups.values()].filter((group) => group.length > 1);
}

function itineraryTask(step: Itinerary, places: Place[]): Task {
  const { trip, operation } = step;
  const { tradeOff, uncertainties } = groundedProposalSchema.shape;
  const ids = places.map(({ id }) => id);
  const dates = tripDays(trip.dates);
  const starts = timeWindows(trip.preferences.pace).map(([start]) => start);
  const minutes = new Map(
    places.map(({ id, visitDuration }) => [id, visitDuration?.minutes ?? 0]),
  );
  const slot = {
    windowStart: strings(starts),
    placeId: strings(ids),
    alternativePlaceId: strings([...ids, "none"]),
  };
  const output = z.strictObject({
    days: z.array(
      z.strictObject({
        date: z.string(),
        slots: z.array(
          z.strictObject({
            windowStart: z.enum(starts),
            placeId: z.string(),
            alternativePlaceId: z.string(),
          }),
        ),
      }),
    ),
    tradeOff: z.string(),
    weatherDates: z.array(z.string()),
    fxPairs: z.array(z.unknown()),
    uncertainties: z.array(z.string()),
  });
  return {
    name: "itinerary",
    prompt: operation === "draft" ? itineraryPrompt : repairPrompt,
    data: {
      dates,
      timeWindows: timeWindows(trip.preferences.pace),
      visitsPerDay: timeWindows(trip.preferences.pace).length,
      sameSite: sameSite(ids),
      preferences: trip.preferences,
      partySize: trip.partySize,
      budgetLimit: trip.budget.limit,
      includedCategories: trip.budget.includedCategories,
      places: places.map((place) => ({
        id: place.id,
        name: place.name,
        category: place.category,
        setting: place.setting,
        minutes: place.visitDuration?.minutes,
        admission: admission(place),
        at: [
          Number(place.coordinates.latitude.toFixed(3)),
          Number(place.coordinates.longitude.toFixed(3)),
        ],
      })),
      forecast: step.forecast,
      fxPairs: step.fxPairs,
      ...(operation === "repair" && {
        issues: step.issues,
        previousSchedule: step.proposal?.days,
      }),
    },
    schema: object({
      days: list(object({ date: strings(dates), slots: list(object(slot)) })),
      tradeOff: strings(tradeOff.options),
      weatherDates: list(strings(dates)),
      fxPairs: list(
        object({
          base: strings(currencySchema.options),
          quote: strings(currencySchema.options),
        }),
      ),
      uncertainties: list(strings(uncertainties.element.options)),
    }),
    maxTokens: 2000,
    toReply(raw) {
      const parsed = output.safeParse(raw);
      if (!parsed.success) return null;
      const plan = parsed.data;
      const used = new Set(
        plan.days.flatMap(({ slots }) =>
          slots.map(({ placeId }) => visitKey(placeId)),
        ),
      );
      return {
        role: "itinerary",
        operation,
        proposal: {
          ...plan,
          cityId: trip.cityId,
          days: plan.days.map(({ date, slots }) => ({
            date,
            slots: slots.map(({ windowStart, placeId, alternativePlaceId }) => {
              // Alternatives are optional, so a repeated one is dropped. A repeated visit is left for the validator.
              const spare =
                alternativePlaceId !== "none" &&
                !used.has(visitKey(alternativePlaceId));
              if (spare) used.add(visitKey(alternativePlaceId));
              return {
                placeId,
                startTime: windowStart,
                endTime: addMinutes(windowStart, minutes.get(placeId) ?? 0),
                ...(spare && { alternativePlaceId }),
              };
            }),
          })),
          weatherDates: [...new Set(plan.weatherDates)],
          uncertainties: [...new Set(plan.uncertainties)],
        },
      };
    },
  };
}

function taskFor(step: AgentStep): Task | undefined {
  if (step.role === "coordinator") return coordinatorTask(step);
  // The server looks places up, so callers cannot supply names or prices.
  const places = [...new Set(step.placeIds)].flatMap(
    (id) => getCatalogPlace(id) ?? [],
  );
  if (
    places.length !== step.placeIds.length ||
    places.some(({ cityId }) => cityId !== step.trip.cityId)
  )
    return;
  return itineraryTask(step, places);
}

const completionSchema = z.object({
  choices: z
    .array(
      z.object({
        finish_reason: z.string().nullable(),
        message: z.object({ content: z.string().nullable() }),
      }),
    )
    .min(1),
  usage: z
    .object({
      prompt_tokens: z.int().nonnegative(),
      completion_tokens: z.int().nonnegative(),
    })
    .optional(),
});

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Check the request, reserve one attempt, then call Groq once. Nothing is retried. */
export function createHandler({
  groqKey,
  reserve,
  fetch: request = fetch,
}: {
  groqKey: string | undefined;
  reserve: () => Promise<Reservation>;
  fetch?: typeof fetch;
}) {
  return async (incoming: Request): Promise<Response> => {
    const origin = incoming.headers.get("origin");
    const allowed = origin !== null && allowedOrigins.includes(origin);
    const headers = {
      Vary: "Origin",
      "Cache-Control": "no-store",
      ...(allowed && { "Access-Control-Allow-Origin": origin }),
    };
    const refuse = (status: number, error: string) =>
      Response.json({ error }, { status, headers });

    // Browsers honor this. The usage limit is what stops direct callers.
    if (!allowed) return refuse(403, "origin");
    if (incoming.method === "OPTIONS")
      return new Response(null, {
        status: 204,
        headers: {
          ...headers,
          "Access-Control-Allow-Methods": "POST",
          "Access-Control-Allow-Headers": "content-type",
          "Access-Control-Max-Age": "3600",
        },
      });
    if (incoming.method !== "POST") return refuse(405, "method");

    const body = await incoming.text();
    if (body.length > maxStepBytes) return refuse(413, "too_large");
    const step = agentStepSchema.safeParse(parseJson(body));
    const task = step.success && taskFor(step.data);
    if (!task) return refuse(400, "invalid_input");
    if (!groqKey) return refuse(503, "disabled");

    try {
      const reservation = await reserve();
      if (reservation === "quota") return refuse(429, "quota");
      if (reservation !== "reserved") return refuse(503, "disabled");

      const response = await request(groqUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${groqKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: "system", content: task.prompt },
            { role: "user", content: JSON.stringify(task.data) },
          ],
          temperature: 0.2,
          reasoning_effort: "low",
          include_reasoning: false,
          max_completion_tokens: task.maxTokens,
          response_format: {
            type: "json_schema",
            json_schema: { name: task.name, strict: true, schema: task.schema },
          },
        }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) {
        console.error(`Groq returned ${response.status}`);
        return refuse(response.status === 429 ? 429 : 502, "provider");
      }
      const completion = completionSchema.parse(await response.json());
      const { message, finish_reason } = completion.choices[0]!;
      const reply =
        finish_reason === "stop"
          ? task.toReply(parseJson(message.content ?? ""))
          : null;
      return Response.json(
        {
          reply,
          model,
          usage: {
            inputTokens: completion.usage?.prompt_tokens ?? null,
            outputTokens: completion.usage?.completion_tokens ?? null,
          },
        },
        { headers },
      );
    } catch (error) {
      console.error(
        `Agent step failed: ${error instanceof Error ? error.name : "unknown"}`,
      );
      return refuse(502, "provider");
    }
  };
}
