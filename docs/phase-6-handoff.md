# Phase 6 handoff

**Passed locally.** The guest and simulated planners met the local evaluation targets, the scope's automated test counts and the core coverage target. Phase 6 incurred **₹0** in additional expenditure. Human usefulness and public release acceptance remain open.

## Pre-change baseline

The Phase 5 working tree passed lint, formatting, strict TypeScript, **188/188 Vitest tests**, the production build, and **9/9 Chrome workflows** on Node 26.13.1, npm 11.20.0 and Chrome 159.0.8154.113. The baseline main JavaScript was **480.48 kB** minified and **133.93 kB** gzip. The lazy graph chunk was **1,002.66 kB** minified and **270.59 kB** gzip. No comparable TypeScript coverage report existed before the coverage provider was added.

The existing tests already covered most execution and failure paths. The main gaps were a fixed held-out dataset with independent success criteria, exact domain-call accounting, save-time revalidation, failure classifications for unavailable replies, and persistent monitoring export and deletion. Work prioritized money and approval, bounded cancellation and recovery, then comparable scoring and performance. The dependency paths identified in the Phase 5 Graphify report were verified in the input/coordinator, graph, validator, revision, storage and React code.

## Local evaluation

The v1.0.0 dataset contains **40 development and 20 held-out scenarios**, each evaluated in both execution modes. Development includes six scenarios per supported city plus four cross-cutting cases. Held-out includes three per city plus two input-boundary cases. Coverage includes varied dates, durations, party sizes, paces, interests, budget levels, seven currencies, rain, outside-horizon forecasts, unavailable FX, absent prices, sparse availability, malformed or unavailable evidence, contradictory and missing fields, unsupported cities and infeasible budgets. The fixed cases contain expectations and budget oracles, with no full expected itinerary. [Rubric](../evaluation/rubric.md)

| Measure                                      | Observed                                                                                                        | Proposed target                                  |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| Feasible completion                          | Development **18/18** and held-out **14/14** in each mode                                                       | ≥90%                                             |
| First-pass simulated reply schema            | Development **74/74**, held-out **35/36**                                                                       | ≥95% where applicable                            |
| Accepted plans passing hard validation       | **64/64** across both splits and modes                                                                          | 100%                                             |
| Unsupported forecast dates correctly labeled | **56/56** date-and-mode observations                                                                            | 100%                                             |
| Correct tool selections                      | **120/120** executions                                                                                          | ≥90%                                             |
| Budget accuracy and attraction IDs           | **110/110** budget oracles and **931/931** attraction references                                                | All displayed accepted figures and IDs validated |
| Unsupported structured evidence fields       | **0/1,834**                                                                                                     | No unsupported structured claims                 |
| Clarification and safe rejection             | **10/10** expected clarifications and **18/18** expected rejections                                             | Report separately                                |
| Simulated repair and fallback                | **1/2** repairs and **1/1** planned fallback. The deliberately failed second repair recovered through fallback. | Report actual outcomes                           |

Each mode returned 32 complete drafts, 16 valid partial drafts, nine correct rejections and three clarification-only outcomes. There were zero unexpected failures and zero invalid outputs. Scoring uses the same normalized evidence for both modes. The simulated fixtures reuse the rule-based schedule builder. Human usefulness, manual-planning time, live inference latency, quality and usage were not measured. [Evaluation summary](../evaluation/results/summary.md) · [Full results](../evaluation/results/v1.json)

## Quality gates and hardening

- **196/196 Vitest cases** across 15 files include **106 unit, 89 integration and one paired evaluation gate**. Coverage over graph, validation and budget is **99.22% lines** and **95.72% branches**. Every one of the three modules exceeds the 80% line and branch gates. Coverage is scoped to those modules.
- **10/10 browser workflows** plus the opt-in performance benchmark passed. Checks covered setup, generation, partials, rejecting a duplicate submission during an active run, cancellation, editing, approval, save and reload, import and export, deletion, monitoring, network and storage failures, and responsive keyboard use. The suite used loopback development and production preview, with zero unexpected external browser requests and zero uncaught page errors.
- The controlled adversarial cases cover more than 15 distinct fixtures from the existing and added checks. They include malformed replies, unsupported or redundant operations, counterfeit attraction IDs, overlapping activities, forged amounts, negative and overflowing numbers, large inputs and body limits, untrusted text, unsafe links, approval changes, exhausted limits, stale completions and concurrent runs. The dependency audit reported **zero known advisories** and the source/bundle scan found no matching credential values.
- Changes enforce budget tool accounting, reserve a budget execution before acquisition, revalidate before saving, distinguish unavailable replies and unsupported forecast dates, and record cancelled and failed runs with normalized outcomes. History stores at most 20 summaries with event detail, and supports export and deletion independently from plans. [Security review](security-review.md) · [Monitoring](monitoring.md)
- The root lockfile installed offline from the populated cache. Local lint, formatting, type checking, coverage and build passed. The GitHub Actions workflow includes dependency installation, static checks, coverage and the paired evaluation, production build and Chrome workflows on the documented Ubuntu 24.04 runner image. No remote CI execution was verified. [Runner software inventory](https://github.com/actions/runner-images/blob/main/images/ubuntu/Ubuntu2404-Readme.md)

Warm application p50 in Chrome was **16.60 ms** for rule-based planning and **24.00 ms** for simulation with 20 samples per mode. Cold usable-form p50 was **353.80 ms** across 20 fresh contexts. IndexedDB save and read p50 were both **3.40 ms**. The production graph chunk was **1,002.79 kB** minified and **270.69 kB** gzip. [Performance report](performance-report.md)

## Deliverables

| Path                                                                                                                                     | Change                                                                                                         |
| ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `evaluation/cases/`, `evaluation/*.ts`, `evaluation/results/`, `evaluation/rubric.md`                                                    | Versioned synthetic cases, offline runner, rubric, machine-readable evaluation and performance measurements.   |
| `src/planner/{coordinator,evidence,guest,monitoring}.ts`, `src/agents/graph.ts`, `src/tools/weather.ts`, `src/schemas/{evidence,run}.ts` | Shared weather horizon and deadline, budget/tool accounting, typed unavailable replies and compact monitoring. |
| `src/storage/local.ts`, `src/app/{main.tsx,workflow.ts}`                                                                                 | Save boundary validation, bounded history and browser controls for export, clear and interrupted run status.   |
| `tests/unit/monitoring.test.ts`, integration suite and `tests/browser/`                                                                  | Regression checks, browser robustness and reproducible performance sampling.                                   |
| `package.json`, `package-lock.json`, `vite.config.ts`, `tsconfig.json`, `.github/workflows/ci.yml`                                       | Pinned root test tooling and quality gates.                                                                    |
| [Monitoring](monitoring.md), [security](security-review.md), [performance](performance-report.md), architecture and README               | Operational instructions and observed results.                                                                 |

The pre-existing working-tree changes from Phases 2–5 remain in place. Phase 0 evidence and experiments remain in their original locations. The final Ponytail review retained one validator, one money calculation path, the existing tool dispatcher, native browser storage, and the application event stream. The test dependencies are development-only.

## Graphify freshness

Graphify **0.9.132** refreshed the code-only graph at **2026-12-23T12:19:46.731Z** using the worktree based on `51d4455b80ef361ffe90442c260d80befdd4878b`. The 69-path source fingerprint is `e727cf5404f9559ce3075713c6ed6fc64df6b02eb41bdd650fe88db874b840c1`. Automatic skill refresh and model naming were disabled. The report shows **640 nodes, 1,830 clustered edges and 29 communities**. Extraction and clustering used zero model tokens.

Diagnostics found no missing or dangling endpoints. The extractor recorded one apparent self-call in a test fixture. Source inspection confirms that its similarly named method calls the imported catalog search function. Generated graph artifacts are Git-ignored. Graph report (local only, `graphify-out/phase-6/GRAPH_REPORT.md`) · Interactive graph (local only, `graphify-out/phase-6/graph.html`) · Source snapshot (local only, `graphify-out/phase-6/source-snapshot.json`)

## Phase 7 readiness

The local guest planner and workflow are ready for a separate release preparation pass. The lazy graph bundle remains about 1 MB minified. Admission data, opening hours, routing estimates and forecast horizon have documented limits. Same-origin browser code has access to local storage. Before public release, verify deployment headers, signed-out guest behavior on the final origin, remote CI, and browser accessibility beyond the tested Chrome widths. A human usefulness and manual-time study remains open. Keep hosted inference and real-model replay gated on eligibility, zero-cost verification, quota and disable controls, and an actual signed-out trace. Phase 7 was not started.
