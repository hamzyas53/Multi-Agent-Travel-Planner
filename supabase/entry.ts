import { createHandler, type Reservation } from "./agent-step";

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Promise<Response>): void;
};

const { default: secretKey } = JSON.parse(
  Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}",
) as { default?: string };

async function reserve(): Promise<Reservation> {
  const response = await fetch(
    `${Deno.env.get("SUPABASE_URL")}/rest/v1/rpc/reserve_agent_attempt`,
    {
      method: "POST",
      headers: { apikey: secretKey ?? "", "Content-Type": "application/json" },
      body: "{}",
      signal: AbortSignal.timeout(5_000),
    },
  );
  if (!response.ok) throw new Error(`Usage gate returned ${response.status}`);
  const result: unknown = await response.json();
  return result === "reserved" || result === "quota" ? result : "disabled";
}

Deno.serve(createHandler({ groqKey: Deno.env.get("GROQ_API_KEY"), reserve }));
