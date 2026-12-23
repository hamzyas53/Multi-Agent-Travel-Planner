# Phase 4 handoff

**Passed locally on the pinned toolchain.** The browser LangGraph executes two local simulated roles, validates their outputs and requested tools, and checks the resulting schedule and budget before review. The Phase 3 guest path remains independently callable. Additional expenditure was **₹0**.

## Baseline and scope

Reviewed scope v0.4, the Phase 4 brief, AGENTS.md, the architecture and previous phase reports. Checked the Phase 3 Graphify report against the shared state, catalog resolver and search, weather and FX adapters, budget calculator, schedule builder, validator, guest correction, browser graph spike and synthetic fixtures. The pre-change baseline passed **141/141 tests across 10 files** and strict TypeScript checking. Phase 0 evidence remains in its existing location.

## Implemented workflow

- **Coordinator, `planner_v1`.** Reads confirmed requirements and destination metadata. Returns clarification or a bounded tool plan. The fixed registry validates the whole plan against the confirmed trip before any selected operation executes.
- **Itinerary agent, `itinerary_v1` and `repair_v1`.** Proposes dated catalog IDs, local slots, alternatives, typed weather and FX references, a trade-off code and uncertainty flags. A repair uses the same role and the existing evidence. The application attaches verified costs and renders the explanation.
- **Graph.** Input and destination resolution → clarification or coordinator → tool selection → evidence → itinerary → grounding, budget and validation → review, partial result or one repair → revalidation → evidence-only deterministic fallback when needed. Hard-invalid candidates are withheld. Valid complete drafts await explicit approval of the current settled revision.
- **Limits and trace.** A run can execute three simulated agent calls, six domain tool calls and one repair. The 60-second deadline covers the complete run. The planner accepts a single active revision, aborts pending waits on cancellation or supersession, and refuses approval and resumption for obsolete revisions. Serializable state and events capture observable outcomes, with prompt versions on agent events.

The simulation defaults to offline weather and FX outcomes. Provenance and result checks reject fabricated evidence. Verified catalog searches can be reused by exact arguments. Unnecessary weather and FX calls are skipped after catalog acquisition. The authoritative validator also rejects an incomplete budget when the known lower subtotal already exceeds the confirmed limit.

## Files created or changed

| Path                                                                        | Change                                                                                                                                                            |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/agents/{contracts,graph,simulated-fixtures}.ts`                        | Contextual tool and evidence checks, typed browser graph and lifecycle, offline two-role executor.                                                                |
| `src/schemas/{planner,run,tools}.ts`                                        | Strict versioned reply contracts, shared execution limits, serializable simulated state and structured events.                                                    |
| `src/planner/{coordinator,evidence,guest,itinerary,validate,wait}.ts`       | Shared acquisition and result normalization, rain threshold reuse, cancellation-aware adapter waiting, budget execution accounting and known-subtotal validation. |
| `src/app/{guest.ts,main.tsx}`                                               | Shared JSON parsing and a lazy simulation entry with result and trace display. Guest planning stays directly available.                                           |
| `docs/prompts/{planner,itinerary,repair}-v1.md`, `docs/prompt-log.md`       | Versioned role instructions, synthetic examples, content hashes and fixture check results.                                                                        |
| `tests/integration/simulated.test.ts`, `tests/unit/prompt-examples.test.ts` | Graph, lifecycle, guardrail and documented example coverage.                                                                                                      |
| `README.md`, `docs/{architecture,decisions,phase-4-handoff}.md`             | Setup, boundaries, graph diagram, decisions, verification and limitations.                                                                                        |

## Example execution traces

Both traces were observed in the Chrome production build on a synthetic two-day Paris trip with two travelers.

| Case           | Completed events, in execution order                                                                                                                                                                                                                   | Result                                                                                                                                              |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Default sample | Resolve Paris → input passed → `planner_v1` → tool selection passed → catalog search available → weather unavailable → evidence collected → `itinerary_v1` → budget calculated → constraints passed → awaiting review                                  | Musée Carnavalet and Petit Palais. Estimated **€76–€128**, four domain executions, two simulated agent invocations, zero repairs. Approval pending. |
| €0.01 budget   | Resolve Paris → input passed → `planner_v1` → tool selection passed → catalog cache hit → weather unavailable → evidence collected → `itinerary_v1` → budget calculated → hard budget failure → rule-based fallback recalculated and failed validation | Partial result with validation and budget details. No itinerary offered for review.                                                                 |

Offline repair cases also observed a rejected catalog ID, `repair_v1`, exactly one revalidation, and review. When the repair kept an unsupported ID, the same evidence supported a separately checked rule-based fallback. The displayed traces contain local operation durations. They contain no inference timings, model usage or private reasoning.

## Verification

| Check                      | Observed result                                                                                                                                                                                                                                                                                              |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Runtime                    | Node 26.13.1 and npm 11.20.0 from the pinned project setup.                                                                                                                                                                                                                                                  |
| Lint, formatting and types | `npm run lint`, `npm run format:check` and `npm run typecheck` passed.                                                                                                                                                                                                                                       |
| Offline suite              | `npm test` passed **178/178 tests across 12 files**. This includes the 141 prior tests, 34 simulation cases, and three checks of the five documented JSON examples.                                                                                                                                          |
| Vite production build      | Passed. Main JavaScript was 442.35 kB minified and 122.70 kB gzip. The lazy graph chunk was 1,006.02 kB minified and 271.78 kB gzip, triggering Vite's chunk-size advisory.                                                                                                                                  |
| Chrome 159.0.8154.113      | Development and production at `/phase-4-probe/` passed independent guest planning, cancellation while loading the graph, simulated review, over-budget rejection, unsupported city, clarification and resumption, and malformed JSON. Both contexts recorded zero external requests and zero browser errors. |

For a manual smoke check, run `npm run dev` or build and run `npm run preview`. Use the default sample with **Plan trip** and **Run local simulation**. Change the limit to 1 minor unit to exercise the partial result. Use a duration without a start date to exercise clarification, then restore the confirmed dates and run again. The optional local Chrome harness is `.local/phase4-browser-smoke.mjs`. It reuses the Phase 0 Playwright installation and blocks external browser requests. The automated timeout test uses a simulated clock and a pending fixture.

## Limits and Phase 5 readiness

The fixture itinerary executor uses the Phase 3 scheduling function to generate synthetic replies. The results verify workflow behavior and give no measurement of real model quality or live inference. Public weather and FX availability, real venue hours and complete admission coverage remain outside this verification. Cancellation stops waiting and discards late completions. An injected adapter must honor the supplied abort signal to stop its own work.

Phase 5 can build interactive revision and approval around the current-run key, checkpoint normalized state and a compact trace, and add local save, reopen, delete and import/export tests. Persist only the validated and explicitly approved revision. Full persistence, interactive review and hosted inference remain outside Phase 4. Phase 5 has not started.

## Graphify freshness

Local report (local only, `graphify-out/phase-4/GRAPH_REPORT.md`) · Graph JSON (local only, `graphify-out/phase-4/graph.json`) · Interactive graph (local only, `graphify-out/phase-4/graph.html`) · Source snapshot (local only, `graphify-out/phase-4/source-snapshot.json`)

Graphify 0.9.132 refreshed the graph at **2026-12-23T02:15:50.762Z** from the working tree based on `51d4455b80ef361ffe90442c260d80befdd4878b`. The ordered 51-path source fingerprint is `552c793fc083d677a1b4d84a97adb8e3c2c16218cc68d4363eef49e33588ee60`. The initial Phase 4 scan sent 50 code files to the AST extractor. Seven produced no symbols. Source review and tests cover those paths.

The report contains **454 nodes, 1,187 edges and 16 communities**, with zero model tokens. Post-build diagnostics found zero missing endpoints, dangling endpoints, duplicate endpoint pairs and self-loops. The local extraction used `--code-only --no-gitignore` with `.graphifyignore`, `GRAPHIFY_NO_AUTO_REFRESH=1`, `GRAPHIFY_BACKEND=none` and `cluster-only --no-label`. Generated artifacts are Git-ignored.

## Ponytail review

Reused the installed LangGraph browser entry, the Phase 1 schemas, the Phase 2 tools and the Phase 3 acceptance gate. Shared the tool dispatcher, outcome normalization and rain rule across callers. The versioned instructions stay in documentation, outside the browser bundle. The root lockfile and dependency set are unchanged. The fixture adapter, abort handling and review key address the current workflow without a provider, persistence framework or generic execution layer.
