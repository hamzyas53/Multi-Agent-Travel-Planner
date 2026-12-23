# Live AI setup

Live AI is **switched on**. It runs on the owner's Supabase project and Groq account. The steps below record how it was set up, and how to repeat it for another copy. [First results](evaluation-report.md#live-model-trials)

```mermaid
flowchart LR
  App["Browser app"] -->|"trip settings and place IDs"| Function["Supabase function<br/>agent-step"]
  Function -->|"1. reserve one attempt"| Gate[("Usage limit<br/>and off switch")]
  Function -->|"2. ask the model"| Groq["Groq<br/>gpt-oss-20b"]
  Groq --> Function
  Function -->|"structured reply"| App
  App --> Checks["Same validation, repair,<br/>fallback and approval"]
```

## Where the key goes

The Groq key goes in Supabase under **Edge Functions → Secrets**, and nowhere else. The app needs no `.env` file. Never put the key in chat, in the code, in GitHub or in `src/app/live-config.ts`. Everything in the website's code is public.

## Steps for the owner

1. **Groq.** Create an account at <https://console.groq.com> and stay on the Free plan with no payment method. Groq's [terms](https://console.groq.com/docs/legal/services-agreement) require users to be 18 or older. Open **API Keys**, select **Create API Key**, and copy the key.
2. **Supabase.** Create a project at <https://database.new> on the Free plan. Save the database password in your password manager. This setup does not use it again.
3. **Secret.** In the project, open **Edge Functions → Secrets**. Add the key `GROQ_API_KEY`, paste the Groq key as its value, and save.
4. **Project ID.** Copy it from **Project Settings → General**. It is not a secret.
5. **Sign in once on this computer.** Run the command below and approve it in the browser.

```powershell
npx supabase@3.8.0 login
```

## Steps for the maintainer

Replace `PROJECT_ID` in each command.

```powershell
npx supabase@3.8.0 db query --remote=PROJECT_ID --file supabase/migrations/20261224000000_agent_gate.sql
```

```powershell
npm run build:function
```

```powershell
npx supabase@3.8.0 functions deploy agent-step --use-api --remote=PROJECT_ID
```

Check that a request is refused while the switch is off. Then turn it on:

```powershell
npx supabase@3.8.0 db query --remote=PROJECT_ID "update agent_private.gate set enabled = true"
```

Set `liveAgentUrl` in `src/app/live-config.ts` to `https://PROJECT_ID.supabase.co/functions/v1/agent-step`. Run the checks, make one real plan locally, then publish.

## Keep it on, and check before a demo

Leave live AI on. Recruiters may open the site at any time, and the limits cap its use. Turn it off only if usage looks wrong, the key may have leaked, or a provider starts asking for payment.

The main risk is a pause. Supabase [pauses free projects](https://supabase.com/docs/guides/platform/free-project-pausing) after about a week of low activity. It emails a warning about a week before. While paused, live AI is unavailable and the other modes still work.

Before an interview:

1. **The day before,** open the project in the [Supabase dashboard](https://supabase.com/dashboard/project/jppofqjbjbgpwxvvarpn). If it is paused, select **Resume project**.
2. **The day before,** make one plan on the live site with **Live AI agents**.
3. **On the day,** make one more plan, then wait a minute. The daily limit resets at midnight UTC.

If live AI fails during the demo, use rule-based planning and show the [live timeline screenshot](images/portfolio/live-ai-timeline.png).

## Turn it off

This takes effect on the next request:

```powershell
npx supabase@3.8.0 db query --remote=PROJECT_ID "update agent_private.gate set enabled = false"
```

## Limits

| Limit                 | Value                                     | Reason                                                        |
| --------------------- | ----------------------------------------- | ------------------------------------------------------------- |
| Model calls per day   | 60, about 20 to 30 plans for all visitors | Below Groq's published free limit of 100                      |
| Model calls per month | 600                                       | Limits damage from abuse                                      |
| Calls per plan        | 3, including one repair                   | Set by the workflow                                           |
| Tokens per minute     | 8,000, set by Groq                        | Plans made close together can be refused, and the app says so |

The original scope proposed 12 calls a day and 60 a month. That allows only about five plans a day, so the starting values are higher. They are stored in `agent_private.gate`.

A call counts even if it fails. Nothing is retried. The function accepts only known fields, looks up places itself and returns no free text, so it cannot be used as a general chatbot. The origin check stops other websites but not a direct script. The usage limit is what stops those.

## Local checks

`npm test` runs the function with a fake Groq. `node evaluation/live-trials.mjs` repeats the seven real trips and uses up to 21 of the day's model calls. `node tests/supabase-gate.mjs` tests the usage limit on a temporary local PostgreSQL. It needs the packages from the [Phase 0 handoff](phase-0-handoff.md) and does not run in CI.

## Code graph

The local Graphify report was refreshed at 2026-12-23T23:24:01.345Z from commit `73b5acd` with the live AI changes applied. Its source fingerprint is `76887b83ae6c9bb3767430d2db626bf5f72512f7ec0d707ebd4cc8401f36e860`. The report is `graphify-out/live-ai/GRAPH_REPORT.md`, on the owner's computer only.
