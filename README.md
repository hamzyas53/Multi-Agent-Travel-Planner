# Multi-Agent Travel Planner

A browser-first workspace for short trips to Istanbul, Budapest, Naples, Athens, Zurich and Paris. It builds day-by-day schedules from 156 catalog entries, calculates a party budget, and lets you revise and approve the result. Planning and saved itineraries work without an account.

[Open the public demo](https://hamzyas53.github.io/Multi-Agent-Travel-Planner/) · [Phase 7 release verification](docs/phase-7-handoff.md)

## Run locally

Use Node **26.13.1** and npm **11.20.0** from the repository root.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run dev
```

Open the loopback URL printed by Vite. Choose **Paris museum break** under **Try an example**, then select **Build itinerary**. The sample schedules Musée Carnavalet and Petit Palais and estimates **€76–€128** for two travelers. The estimate combines sourced admission for the specified collections with sample food and transport ranges.

![Published Paris itinerary with an approved revision, estimated party budget and catalog-backed day cards](docs/images/phase-7-desktop.png)

## Plan, review and save

1. Set destination, travel dates or duration, party size, interests and pace. Choose a budget currency and included expenses. Supply optional estimates for food, local transport, accommodation and flights.
2. Build an itinerary. Inspect local time slots, sources, weather coverage, unknown prices, budget ranges and the **How this plan was built** timeline.
3. Remove, swap or reorder visits, rebuild a day, or apply updated trip constraints. Changing city, dates or pace requires rebuilding the trip. Every accepted edit creates a pending revision and recalculates budget and validation.
4. Select **Approve revision** when the schedule is complete and the estimate fits the budget. Then select **Save itinerary**. Reopen or delete saved revisions in **Saved itineraries**, or save and restore one pending draft checkpoint.
5. Use **Export JSON** for a portable copy, or **Print** for a layout tailored to the itinerary. **Import itinerary JSON** validates a version 1 export and opens it as a new draft. Review and approve it again before saving.
6. Open **Recent local runs** in **Saved itineraries** to review, export or clear the browser's 20-run monitoring history.

## Execution modes

| Mode                     | Behavior                                                                                                                                                                                                                       |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Rule-based planning      | Runs the local catalog, schedule builder, budget calculator and validator. Optional public lookups use Open-Meteo and Frankfurter when eligible. With lookups off, the planner can run after page load without network access. |
| Simulated agent workflow | Runs local fixture replies through the browser LangGraph coordinator, tool selection, schedule validation and repair or fallback. The timeline measures local execution events. This mode uses no model inference.             |

![Published mobile execution timeline labeled as a simulated agent workflow with fixture replies](docs/images/phase-7-mobile.png)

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

The browser suite uses an installed Google Chrome and the pinned Playwright package from the root lockfile. It starts loopback development and preview servers, checks the production build under a project subpath, and intercepts public-data requests. The evaluation command scores 40 development and 20 held-out synthetic scenarios in both execution modes. It writes local JSON results and a summary. Routine CI runs the same evaluation checks as part of the test suite.

## Deploy

On the approved public GitHub repository, select **GitHub Actions** under **Settings → Pages → Source**. In **Actions → Planner quality checks**, manually run the workflow on the default branch to publish a checked `dist/` artifact. Use the deployment job's URL and `revision.json` to verify the release. The [deployment guide](docs/deployment.md) covers configuration and evidence. The [runbook](docs/runbook.md) covers recovery and rollback.

## Limits and data handling

- Travel times and venue hours are unknown. The planner uses approximate geographic grouping and estimated visit durations. Some admissions have scoped source prices. Many remain unknown.
- Forecasts have date limits and timestamps. Cross-currency estimates require usable reference rates. An incomplete budget blocks approval.
- Saved revisions and the draft checkpoint are tied to the browser and origin. Browser storage can be denied or cleared. Export a JSON copy to keep it independently. Imported public-data snapshots are discarded and current costs are recalculated.
- Hosted inference and genuine recorded replay are outstanding under the original project scope. The static portfolio uses local execution and optional credential-free public data requests.

[Phase 6 handoff](docs/phase-6-handoff.md) · [Evaluation results](evaluation/results/summary.md) · [Monitoring](docs/monitoring.md) · [Phase 5 handoff](docs/phase-5-handoff.md) · [Architecture](docs/architecture.md) · [Decisions](docs/decisions.md) · [Catalog provenance](data/provenance.md) · [Phase 0 report](docs/phase-0-report.md)
