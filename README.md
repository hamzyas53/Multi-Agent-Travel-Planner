# Multi-Agent Travel Planner

A browser app that plans short city trips, checks every plan against hard rules and a budget, and waits for a person to approve the result. It covers Istanbul, Budapest, Naples, Athens, Zurich and Paris.

**[Try the live demo](https://hamzyas53.github.io/Multi-Agent-Travel-Planner/)**. It needs no account. The site was last checked signed out on 23 December 2026, including one real AI plan, serving revision `d83b3eb`.

![A two-day Paris itinerary awaiting approval, with a party budget and validation results](docs/images/portfolio/itinerary.png)

> **How AI is used.** In **Live AI agents** mode, two agent roles are answered by GPT-OSS 20B on Groq, through a small Supabase function. **Rule-based planning** uses no AI. **Simulated agent workflow** replays local fixtures so the recovery steps can be shown on demand. All three pass the same validation, budget and approval code.

| Status      | Parts                                                                                                                                                   |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Implemented | Live AI agents, rule-based planner, LangGraph routing, tools, validation, budget, editing, approval, saved trips, import and export, execution timeline |
| Simulated   | The simulated mode's coordinator, itinerary and repair replies                                                                                          |
| Pending     | A recorded replay of a real model run, understanding free-text requests, a usefulness study with people                                                 |

## The problem

Planning a short trip means combining places, dates, weather, prices and exchange rates from separate sources. A language model can write a convincing plan with an invented attraction or a wrong total. This project explores the opposite approach: agents may propose, and ordinary code decides what is acceptable.

## Features

- **Trip setup** with dates or duration, party size, interests, pace, budget and included expenses.
- **Day-by-day itineraries** built from 156 catalog places with source links and alternatives.
- **Party budget** as a range, with unknown prices listed and never guessed.
- **Weather and exchange rates** from public services when you opt in, with source and retrieval time.
- **Editing** to swap, reorder or remove visits, rebuild a day or change the trip. Each edit is checked again.
- **Approval** tied to one exact revision. A plan with unknown costs cannot be approved.
- **Saved trips** in your browser, plus JSON export and import and a print layout.
- **Execution timeline** showing each step, tool, duration and failure.

| Weather and exchange-rate evidence                                                                                                       | Execution timeline (live AI agents)                                                                                                                    |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| ![Paris days with Open-Meteo forecasts and a US dollar budget converted at a Frankfurter rate](docs/images/portfolio/weather-and-fx.png) | ![Timeline of a live run where the AI coordinator and itinerary roles succeed and code validates the plan](docs/images/portfolio/live-ai-timeline.png) |

More screenshots: [trip setup](docs/images/portfolio/trip-setup.png), [budget and validation](docs/images/portfolio/budget-and-validation.png), [editing](docs/images/portfolio/human-edit.png), [saved trips](docs/images/portfolio/saved-itineraries.png), [mobile](docs/images/portfolio/mobile.png) and a [simulated failure with fallback](docs/images/portfolio/execution-timeline.png).

## Technology

React 19, strict TypeScript, Vite, Zod and LangGraph (`@langchain/langgraph/web`), running in the browser. A Supabase function calls Groq for live AI. IndexedDB stores saved trips. Vitest and Playwright run the tests. GitHub Actions checks the code and publishes to GitHub Pages.

## Architecture

The site is static. React holds the workspace state and calls one of the planners. All of them share the same tools, validator and budget calculator, so AI plans get no easier path to approval. Live AI adds one Supabase function, which holds the Groq key and enforces a shared usage limit. See the [system, workflow and deployment diagrams](docs/architecture.md).

### Orchestration

```mermaid
flowchart LR
  Input["Validate input"] --> Coordinator["Coordinator role"]
  Input -->|"unclear"| Clarify["Ask the visitor"]
  Coordinator --> Tools["Check and run tools"]
  Tools --> Itinerary["Itinerary role"]
  Itinerary --> Validate["Validate and price"]
  Validate -->|"repairable, once"| Repair["Repair"]
  Repair --> Validate
  Validate -->|"still failing"| Fallback["Rule-based fallback"]
  Validate -->|"passed"| Review["Human approval"]
  Fallback --> Review
  Review --> Save[("Saved in browser")]
```

A run is limited to three agent calls, six tool executions, one repair and 60 seconds.

### Deterministic tools

The coordinator can only request tools from a fixed list. Code checks every name and argument before anything runs. The tools resolve a destination, search the catalog, fetch weather, fetch an exchange rate and calculate the budget. Money uses whole minor units, such as cents, so totals are exact.

### Human approval

A finished run stops at "awaiting approval". Approval needs a full schedule, passing rules and a complete budget within the limit. Any edit creates a new revision that needs fresh approval. Imported plans always arrive unapproved.

### Persistent memory

IndexedDB keeps approved plans, one draft and the last 20 run summaries on your device. Saved plans are validated again when reopened. Nothing syncs between browsers.

## Evaluation

The offline evaluation runs 60 fixed synthetic scenarios through the rule-based and simulated modes, with 40 for development and 20 held out. It uses the real catalog and code with fixed weather and exchange-rate responses. The rules are in the [rubric](evaluation/rubric.md), and the full numbers are in the [evaluation report](docs/evaluation-report.md).

| Result (23 December 2026)                        | Rule-based planner | Simulated workflow |
| ------------------------------------------------ | ------------------ | ------------------ |
| Feasible trips completed, development / held-out | 18/18, 14/14       | 18/18, 14/14       |
| Accepted plans passing every hard rule           | 32/32              | 32/32              |
| Budget matches the independent answer            | 55/55              | 55/55              |
| Correct tool selection                           | 60/60              | 60/60              |
| Held-out planning time, median / 95th percentile | 5.7 / 11.6 ms      | 13.0 / 23.4 ms     |

**This table measures the software, not a language model.** The simulated replies come from the rule-based scheduler, so matching scores are expected. None of the completed scenarios counts attraction admission in the budget, because most admission prices are unknown.

### Live AI trials

Seven synthetic trips ran against the real model on 23 December 2026. **All seven ended with a plan ready for approval, and the model planned six of them.** Two of the six needed the one allowed repair. In the seventh, Groq's per-minute limit refused the repair and the rule-based fallback took over. The median time was 5.0 seconds, including weather and exchange-rate requests. The prompts were tuned on some of these trips, so this is an early check and not a benchmark. [Details](docs/evaluation-report.md#live-model-trials)

## Security and guardrails

- Zod schemas check every agent reply, tool result, import and saved record.
- Agents return place IDs and time slots. Replies that contain prices, totals or links are rejected.
- Weather and exchange-rate requests go to two fixed services without credentials, and only when you opt in.
- Live AI sends trip settings and place IDs, never free text. The Groq key stays in Supabase.
- The website's files contain no secrets.
- Run history leaves out trip details and prompts.

See the [security review](docs/security-review.md) for the cases tested and the remaining risks.

## Run locally

You need Node **26.13.1** and npm **11.20.0**. No API keys or environment files are required. To run your own copy of live AI, follow the [setup guide](docs/live-ai-setup.md).

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run dev
```

Open the address Vite prints, choose **Paris museum break** under **Try an example**, and select **Build itinerary**. The estimate should read **€76.00–€128.00** for two travelers.

## Checks

```sh
npm run lint
npm run format:check
npm run typecheck
npm run test:coverage
npm run build
npm run test:browser
npm run evaluate
```

There are 209 automated tests and 12 Chrome workflows. Core planning, validation and budget code has 99.23% line and 96.1% branch coverage. The browser suite needs Google Chrome and a finished build. `npm run evaluate` rewrites the files in `evaluation/results/`. To check the published site instead, run `node tests/browser/release.mjs`.

## Deployment

Every push runs the checks. Publishing is a manual run of the same workflow on the default branch, which uploads only `dist/` to GitHub Pages with a revision marker. See the [deployment guide](docs/deployment.md) and [runbook](docs/runbook.md).

## Known limitations

- Live AI has only been tried on a few synthetic trips. It is limited to 60 model calls a day for all visitors, and Groq's free per-minute limit can refuse busy periods.
- Only 7 of 156 places have a sourced admission price. If **Activities** is included in the budget, most plans stay incomplete and cannot be approved. In a test of 360 trips with a very high budget, 8 could be approved with admissions included, and all 360 could without them.
- Opening hours, routes and travel times are unknown. The planner groups places by approximate distance.
- Trip requests use a form. Free text is not interpreted.
- Weather covers only the next 16 days. Weather and exchange rates depend on free services with no guarantee.
- Trips live in one browser and can be lost if its storage is cleared. Export a JSON copy to keep one.
- Only Chrome has been tested.

## Possible improvements

- Evaluate the live agents on a new held-out set and compare them with the rule-based planner.
- Source more admission prices and opening hours.
- Ask people to rate usefulness and time the same task done by hand.
- Interpret free-text requests.

## Data and attribution

- **Places:** [Wikidata](https://www.wikidata.org/wiki/Wikidata:Licensing) (CC0), with seven admission prices from official venue pages. [Provenance](data/provenance.md)
- **Weather:** [Open-Meteo](https://open-meteo.com/), CC BY 4.0, non-commercial use.
- **Exchange rates:** [Frankfurter](https://frankfurter.dev/) reference rates.
- **Ideas:** the travel examples in [awesome-llm-apps](https://github.com/Shubhamsaboo/awesome-llm-apps) informed the split into roles. No code was copied.
- **Dependencies:** licenses ship with the site in [third-party-licenses.md](https://hamzyas53.github.io/Multi-Agent-Travel-Planner/third-party-licenses.md).

This repository has no license yet, so default copyright applies.

## Project documents

[Architecture](docs/architecture.md) · [Evaluation report](docs/evaluation-report.md) · [Demo script](docs/demo-script.md) · [Final report](docs/final-project-report.md) · [Decisions](docs/decisions.md) · [Interview preparation](docs/interview-preparation.md) · [Portfolio summary](docs/portfolio-summary.md)
