# Final project report

> Updated after live AI was added on 23 December 2026. The [Phase 8 handoff](phase-8-handoff.md) records the state before it.

## Executive summary

The Multi-Agent Travel Planner is a free, public travel planning app. Visitors can plan a trip to one of six cities with rules or with live AI agents, inspect the evidence, edit and approve the plan, and save it on their device.

The original scope is not fully complete. Live AI works and has passed a small trial, but it has not had a full evaluation. Free-text requests, a recorded replay and a study of how useful people find the plans were not done.

| Question                                         | Answer                                                                                 |
| ------------------------------------------------ | -------------------------------------------------------------------------------------- |
| Is the current application complete and working? | **Yes**                                                                                |
| Is every original requirement complete?          | **No.** A full model evaluation, replay, free text and the human study are outstanding |
| Is anything blocking the public demo?            | **No**                                                                                 |
| Total spent                                      | **₹0**                                                                                 |

## Objectives

1. Combine places, weather, exchange rates and costs into a short trip plan with visible sources.
2. Let agents propose while code checks facts, dates and money.
3. Keep a person in control of the final plan.
4. Work without an account, and at no cost.
5. Measure the result honestly.

Objectives 1 to 4 are met. Objective 5 is met for the software. It has only started for the model, and is open for people.

## What was built

- A trip form, itinerary view, budget, evidence panel, editor, approval step and saved-trip library
- A rule-based planner, and a LangGraph workflow with two agent roles, answered by a live model or by local fixtures
- A Supabase function that calls Groq, with a shared usage limit and an off switch
- Five deterministic tools: destination, catalog search, weather, exchange rate and budget
- One validator used for new plans, edits, saves, imports and reopened plans
- Local storage, JSON import and export, a print layout, and an execution timeline
- A 60-scenario evaluation, a seven-trip live trial, 209 automated tests, 12 Chrome workflows and an automated release

## Architecture and technology

The site is static. React calls a planner in the browser, the planner calls local tools, and approved plans go to IndexedDB. Open-Meteo and Frankfurter are used when the visitor opts in. Live AI goes through one Supabase function to Groq. [Diagrams and contracts](architecture.md)

| Area               | Choice                                                   |
| ------------------ | -------------------------------------------------------- |
| Interface          | React 19.3.1, strict TypeScript 6.0.3                    |
| Build              | Vite 8.4.5, Node 26.13.1, npm 11.20.0                    |
| Workflow           | `@langchain/langgraph` 1.8.2, web entry point            |
| Validation         | Zod 4.6.7                                                |
| Storage            | IndexedDB                                                |
| Tests              | Vitest 5.1.2, Playwright Core 1.66.1 with Chrome         |
| Checks and hosting | GitHub Actions and GitHub Pages                          |
| Live AI            | GPT-OSS 20B on Groq, Supabase Edge Function and Postgres |

### Main decisions

| Decision                               | Reason and cost                                                                                |
| -------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Code has the final say over every plan | Prevents invented places and wrong totals. Some useful but uncertain plans cannot be approved. |
| Two agent roles, not one per tool      | Fetching data needs no judgment. It has not been compared with a single agent.                 |
| One repair, then a rule-based fallback | A run always ends. A second repair might occasionally have helped.                             |
| Static site with one small AI function | Everything except live AI works without a server. Trips do not sync.                           |
| Keep the simulated mode beside live AI | It shows failure and recovery on demand and costs nothing. It must stay clearly labeled.       |
| Unknown prices block approval          | Budgets stay honest. Most plans that include admissions stay incomplete.                       |

The full record is in [decisions](decisions.md).

## Evaluation

| Result                                 | Rule-based planner |          Simulated workflow |
| -------------------------------------- | -----------------: | --------------------------: |
| Feasible scenarios completed           |              32/32 |                       32/32 |
| Accepted plans passing every hard rule |              32/32 |                       32/32 |
| Budget matches the independent answer  |              55/55 |                       55/55 |
| Correct tool selection                 |              60/60 |                       60/60 |
| Live model, seven-trip trial           |     Not applicable | 6 of 7 planned by the model |

These results come from synthetic scenarios with fixed external data. None of the completed scenarios includes admission prices in the budget. [Full report with splits, limits and targets](evaluation-report.md)

## Testing and security

| Check                                       | Result on 23 December 2026                          |
| ------------------------------------------- | --------------------------------------------------- |
| Lint, formatting and types                  | Passed                                              |
| Automated tests                             | 209/209 passed                                      |
| Core coverage                               | 99.23% lines, 96.10% branches                       |
| Chrome workflows                            | 12/12 passed, 1 optional benchmark skipped          |
| Published site, signed out                  | 4/4 scenarios passed                                |
| Known dependency vulnerabilities            | 0 in the app, 0 in the archived Phase 0 experiments |
| Secret patterns in files, history and build | None found                                          |

The secret scan covered 130 text files, 157 stored file versions and 8 built files. It finds known patterns only. GitHub secret scanning and push protection are on.

Two open points are low risk for this site. GitHub Pages sent no Content Security Policy or framing protection header. Saved approvals can be changed by someone who edits their own browser data. [Security review](security-review.md)

## Deployment

- **Site:** <https://hamzyas53.github.io/Multi-Agent-Travel-Planner/>
- **Repository:** <https://github.com/hamzyas53/Multi-Agent-Travel-Planner>
- **Live revision:** see [revision.json](https://hamzyas53.github.io/Multi-Agent-Travel-Planner/revision.json)

## Expenditure

The total is **₹0**. The project uses GitHub's free tier for public repositories, two free data services that need no key, and the free plans of Groq and Supabase.

## Requirement matrix

Statuses: COMPLETE, PARTIALLY COMPLETE, BLOCKED, NOT IMPLEMENTED, OUT OF SCOPE.

| Requirement                                     | What exists                                                                 | Source                                              | Evidence                                                                             | Status             | Remaining limits                                                              |
| ----------------------------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------ | ----------------------------------------------------------------------------- |
| F1. Trip request by form or natural language    | Full structured form                                                        | `src/app/TripForm.tsx`, `src/app/trip-form.ts`      | Trip tests, Chrome form test                                                         | PARTIALLY COMPLETE | Free text is not interpreted                                                  |
| F2. Clarify unclear input, confirm one city     | Typed clarification before planning                                         | `src/planner/input.ts`, `src/agents/graph.ts`       | 10/10 clarification cases                                                            | COMPLETE           |                                                                               |
| F3. Search six city catalogs                    | 156 places, 23 to 30 per city, with filters                                 | `src/tools/catalog.ts`, `data/`                     | Catalog tests                                                                        | COMPLETE           | The form exposes interests and setting only. 149 admission prices are unknown |
| F4. Weather and exchange rates                  | Opt-in lookups with source, time and stale labels                           | `src/tools/weather.ts`, `src/tools/fx.ts`           | 23 adapter tests, live check                                                         | COMPLETE           | 16-day forecast                                                               |
| F5. Planner and itinerary agents                | Two roles answered by a live model, with contracts, routing and tool checks | `src/agents/`, `supabase/`                          | 50 workflow and live agent tests, seven live trips                                   | COMPLETE           | Small live trial only                                                         |
| F6. Budget, validation, one repair              | Exact totals, one shared validator, one repair                              | `src/tools/budget.ts`, `src/planner/validate.ts`    | 110/110 budgets, coverage above                                                      | COMPLETE           |                                                                               |
| F7. Itinerary, sources, budget, explanations    | Day cards, evidence, categories, balance and warnings                       | `src/app/PlanDetails.tsx`                           | Chrome tests, screenshots                                                            | COMPLETE           | Explanations are fixed text                                                   |
| F8. Edit, regenerate, approve                   | Swap, reorder, remove, rebuild, change trip, approve                        | `src/planner/revision.ts`, `src/app/main.tsx`       | Workspace and Chrome tests                                                           | COMPLETE           |                                                                               |
| F9. Save, reopen, delete, import, export, print | IndexedDB, versioned JSON, print layout                                     | `src/storage/`, `src/app/style.css`                 | Workspace and Chrome tests                                                           | COMPLETE           | One browser only. JSON only                                                   |
| F10. Execution timeline                         | Steps, tools, status, duration and errors                                   | `src/app/PlanDetails.tsx`, `src/schemas/run.ts`     | Monitoring and Chrome tests                                                          | COMPLETE           |                                                                               |
| F11. Works without AI, network or storage       | Rule-based and fixture modes, export when storage fails                     | `src/planner/guest.ts`, `src/app/workflow.ts`       | Chrome failure tests                                                                 | COMPLETE           | The page must load first. It is not an offline app                            |
| F11. Recorded replay of a real model run        | A reserved mode name in the schema                                          | `src/schemas/run.ts`                                | None                                                                                 | NOT IMPLEMENTED    | A real run can now be recorded                                                |
| F11. Fresh AI through GroqCloud and Supabase    | Server function, shared limit and off switch                                | `supabase/`, `src/agents/live.ts`                   | Limit tested with 12 concurrent requests locally, refusals tested on the live server | COMPLETE           | Free-plan limits apply. The owner is responsible for meeting Groq's terms     |
| Prompts and their history                       | Three live versions with measured results                                   | `supabase/prompts.ts`, `docs/prompt-log.md`         | [Prompt log](prompt-log.md)                                                          | COMPLETE           | Tuned on a few trips                                                          |
| Offline evaluation                              | 60 scenarios, 40 and 20 split                                               | `evaluation/`                                       | [Evaluation report](evaluation-report.md)                                            | COMPLETE           | Synthetic data                                                                |
| Model quality, tokens and live delay            | Seven recorded live trips                                                   | `evaluation/live-trials.mjs`                        | [Live trials](evaluation-report.md#live-model-trials)                                | PARTIALLY COMPLETE | No held-out evaluation                                                        |
| Human usefulness and time saved                 | None                                                                        | None                                                | None                                                                                 | NOT IMPLEMENTED    | Needs participants and a manual baseline                                      |
| User ratings and feedback                       | None                                                                        | None                                                | None                                                                                 | NOT IMPLEMENTED    |                                                                               |
| Monitoring                                      | Last 20 runs, export and clear                                              | `src/planner/monitoring.ts`, `src/storage/local.ts` | Monitoring tests                                                                     | COMPLETE           | Local only                                                                    |
| Public deployment and rollback guide            | Automated checks and manual release                                         | `.github/workflows/ci.yml`                          | [Phase 7 handoff](phase-7-handoff.md), live check                                    | COMPLETE           |                                                                               |
| Zero expenditure                                | Free services only                                                          | None                                                | [Free-tier audit](free-tier-audit.md)                                                | COMPLETE           |                                                                               |
| Bookings, live prices, routes, other cities     | None                                                                        | None                                                | None                                                                                 | OUT OF SCOPE       |                                                                               |

## Known limitations

- Live AI has been tried on few trips, and its prompts were tuned on some of them.
- Live AI is shared by all visitors and stops at 60 model calls a day. Groq's per-minute limit can refuse busy periods.
- Plans that include admissions can rarely be approved, because 149 of 156 prices are unknown.
- Opening hours, routes and travel times are unknown.
- Trips stay in one browser and can be lost.
- Weather and exchange rates come from free services with no guarantee.
- Only Chrome was tested, on one desktop machine and an emulated phone size.
- The repository has no license.
- Three small unused functions and one schema remain in the source. Removing all of them changes the built files, so this should wait for the next release.

## Future enhancements

None of these is planned or started.

1. A held-out evaluation of the live agents against the rule-based planner
2. A recorded replay of a real run
3. More sourced admission prices and opening hours
4. A short usefulness study with a timed manual baseline
5. Free-text trip requests
