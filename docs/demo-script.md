# Demo script

Steps 1 to 7 take two to three minutes, and live AI adds about 25 seconds. The demo runs on the [live site](https://hamzyas53.github.io/Multi-Agent-Travel-Planner/). Steps 1 to 7, and one live AI plan, were run against the published site on 23 December 2026. Before a demo, follow the [live AI checklist](live-ai-setup.md#keep-it-on-and-check-before-a-demo).

**Say this early:** "This demo has three modes: live AI, plain rules, and a simulation I use to show failures. They all go through the same checks."

| Steps  | Mode                     | What runs                                                          |
| ------ | ------------------------ | ------------------------------------------------------------------ |
| 1 to 6 | Rule-based planning      | Deterministic code, with real weather and exchange-rate requests   |
| 7      | Simulated agent workflow | A real LangGraph run with fixture agent replies, and no model call |
| 8      | Live AI agents           | Two real model calls through Supabase and Groq                     |

## Before you start

1. Open the site in a private Chrome window so no saved trips appear.
2. Pick two consecutive dates within the next two weeks. Forecasts are not available further ahead.

## Steps

### 1. Set up a trip (20 seconds)

Choose **Paris museum break** under **Try an example**. Then set your two dates, change **Party limit** to `220`, change **Base currency** to **USD**, and tick **Request public weather and FX**.

- **Say:** "The form is structured, so the planner starts from confirmed facts. The food and transport estimates are in euros and the budget is in dollars, so it needs an exchange rate."
- **Shows:** typed input and validation at the boundary.

### 2. Build it (15 seconds)

Select **Build itinerary**.

- **Expect:** two days with Musée Carnavalet and Petit Palais, marked **Awaiting approval**.
- **Say:** "Places come from a catalog of 156 entries with source links. The planner can't invent one."

### 3. Inspect the evidence and budget (30 seconds)

Point to **Forecast snapshot** on each day. In the budget panel, open **Currency conversion**. Then point to **Validation & evidence**.

- **Expect:** a temperature range with a retrieval time, a dated EUR/USD rate, and a total marked **within budget**. It was $81.26–$136.88 at a rate of 1.0693. Yours will differ with the rate.
- **Say:** "Every total is calculated in whole cents by code. An unknown price stays unknown and blocks approval."

### 4. Show the timeline (15 seconds)

Open **How this plan was built**.

- **Expect:** each step and tool with its result and duration, labeled **Rule-based planning**.
- **Say:** "This is a record of what ran, including failures."

### 5. Edit and check again (25 seconds)

Select **Remove** on Musée Carnavalet, then **Rebuild day** on day 1.

- **Expect:** removing the visit gives revision 2, **Partial draft**, with **Approve revision** disabled. Rebuilding gives revision 3, **Awaiting approval**.
- **Say:** "Every edit makes a new revision and runs the same checks. I can't approve an incomplete plan."

### 6. Approve, save and reopen (20 seconds)

Select **Approve revision**, then **Save itinerary**. Reload the page and select **Open** under **Saved itineraries**.

- **Expect:** the approved revision returns.
- **Say:** "It is saved in this browser with IndexedDB. There is no account. The plan is checked again when it opens."

### 7. Show a safe failure (30 seconds)

Choose **Paris museum break** again. Set **Planning mode** to **Simulated agent workflow** and the scenario to **Reject agent draft and recover**. Select **Regenerate trip** and open the timeline.

- **Expect:** "Rule-based fallback used. Itinerary ready for review." The timeline shows a failed itinerary proposal, one failed repair and a successful fallback.
- **Say:** "These agent replies are fixtures, and I'm forcing them to be wrong. The graph rejects the draft, allows one repair, then falls back to the rule-based planner. The bad draft never reaches the user."

### 8. Plan with live AI (25 seconds)

Choose **Paris museum break** again and set your two dates. Set **Planning mode** to **Live AI agents** and select **Regenerate trip**. Open the timeline.

- **Expect:** a checked plan in about 3 to 6 seconds, with steps marked **AI planner_v4** and **AI itinerary_v4**. If the AI is refused or its repair fails, the app says so or uses the fallback.
- **Say:** "Now a real model is choosing the tools and places. Code still sets the times, checks the rules and calculates the budget."

## If you have more time

Set **Planning mode** back to **Rule-based planning**, change **Party limit** to `60`, and select **Regenerate trip**. The app says it could not produce a complete itinerary and keeps the previous plan open.

## If something fails

| Problem                                             | What to do                                                                                                                                                   |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Weather is unavailable                              | Carry on. The day shows the gap and the plan can still be approved. Say that missing weather is shown and never guessed.                                     |
| The exchange rate is unavailable                    | The budget becomes incomplete and approval is blocked, which is worth showing. Then choose the Paris preset again, which returns to euros and needs no rate. |
| Both services are down, or no network after loading | Untick **Request public weather and FX** and use the preset unchanged. It gives **€76.00–€128.00** every time.                                               |
| The site is down                                    | Run `npm ci --ignore-scripts --no-audit --no-fund`, then `npm run dev`, and use the local address.                                                           |
| Live AI is unavailable or over its limit            | Say that the shared free limit was reached, and show rule-based planning. Wait a minute before trying again.                                                 |
| The simulation does not load                        | Reload once. If it still fails, stay in rule-based mode and use the [timeline screenshot](images/portfolio/execution-timeline.png).                          |
| A day rebuild chooses another museum                | Its admission price may be unknown, which blocks approval. Swap to Musée Carnavalet or Petit Palais.                                                         |
