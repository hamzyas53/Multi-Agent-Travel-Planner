# Architecture and domain contracts

The React workspace runs the deterministic guest planner and lazily loads the Phase 4 LangGraph simulation. Both planning entry points run in Node and the browser. The simulation uses two fixture-backed roles and defaults to unavailable weather and FX outcomes. Rule-based planning can opt in to the existing public-data adapters.

## Phase 5 workspace

```mermaid
flowchart LR
  Form["Structured trip setup"] --> Gate["Shared input contracts"]
  Gate --> Workflow["Browser workflow adapter"]
  Workflow --> Guest["Rule-based guest planner"]
  Workflow --> Sim["Simulated LangGraph"]
  Workflow --> Timeline["Observed execution events"]
  Guest --> Review["Versioned itinerary review"]
  Sim --> Review
  Edit["Swap, reorder, remove, rebuild, update constraints"] --> Review
  Review --> Check["Shared validator and budget calculator"]
  Check --> Approve["Explicit approval of complete revision"]
  Approve --> Save["Explicit IndexedDB save"]
  Review --> Checkpoint["Explicit draft checkpoint"]
  Review --> Export["Version 1 JSON and print"]
  Import["Validate JSON and resolve catalog IDs"] --> Review
```

- **Presentation.** `TripForm.tsx` captures the structured request. `PlanDetails.tsx` renders dates, visits, normalized weather, budget, validation issues and measured events. Formatters display existing amounts. The budget calculator supplies every total and category subtotal.
- **Client state.** `main.tsx` owns form input, the open revision, storage status and the latest workflow's event list. An abort controller and identity check protect the active run. Cancellation aborts public-data waits and discards late React updates. The timeline comes from planner event callbacks and the final event array. The guest run remains independent of the lazy simulation bundle.
- **Review.** `planner/revision.ts` uses catalog IDs and evidence, date windows and the common validator. User edits create a new revision number with pending approval and a freshly calculated budget. Day rebuild reserves activity and alternative IDs from retained days. Changes to destination, dates or pace rebuild the whole trip. Failed rebuilds preserve the open revision. Approval requires hard constraints to pass, every pace window to be filled and the full estimate to fit the confirmed limit. An unchanged simulated draft also uses the graph's current-run approval key.
- **Browser memory.** IndexedDB database `multi-agent-travel-planner`, version 1, has a `workspace` object store keyed by string. Approved revisions use `saved/<trip-id>/<revision>` and an insert-only transaction. There is one explicitly written pending checkpoint and a rolling list of up to 20 anonymous run records. The run records include counters, observed outcome and elapsed time. Full events, original requests and tool responses stay in application memory.
- **Storage lifecycle.** Version 1 creates the store in the initial upgrade transaction. Stored itinerary envelopes have a separate version 1 contract. Unknown or invalid envelopes are skipped individually. Future database upgrades can add or migrate records in IndexedDB's version transaction. Future envelope versions need an explicit converter. No older Phase 5 data format exists. Reopening or restoring runs validation against current catalog records and ages public snapshots locally. If stale FX prevents a complete budget, approval is pending in the reopened workspace. Restore performs no acquisition.
- **File exchange.** JSON files have a 256 KiB limit and a strict versioned schema. The importer resolves place IDs against the current destination, checks dates and slots, compares supplied costs and totals to the validator, and clears approval. It assigns a fresh trip ID and replaces external snapshots and free text before the draft enters the workspace. Local and portable exports share the envelope contract. The print stylesheet hides setup, review controls, storage and trace UI.

## Phase 4 orchestration

```mermaid
flowchart TD
  Start([Start revision]) --> Input["Validate trip input and resolve destination"]
  Input -->|Missing, contradictory or unsupported| Clarify["Await clarification"]
  Clarify -. "User submits corrected input as a new revision" .-> Start
  Clarify --> End([End revision])
  Input -->|Confirmed| Coordinator["Coordinator · planner_v1"]
  Coordinator -->|Clarification| Clarify
  Coordinator -->|Tool plan| Selection["Validate selected tools and arguments"]
  Coordinator -->|Malformed reply| Fallback
  Selection -->|Rejected plan| Fallback
  Selection -->|Allowed| Evidence["Execute tools serially and normalize evidence"]
  Evidence -->|No catalog evidence| Fallback
  Evidence -->|Catalog evidence| Itinerary["Itinerary agent · itinerary_v1"]
  Itinerary --> Ground["Ground proposal and check references"]
  Ground --> Validation["Phase 3 validation and deterministic budget, where calculable"]
  Validation -->|Pass| Review["Await review or return a labeled partial result"]
  Validation -->|Repairable and allowance remains| Repair["Itinerary agent · repair_v1, once"]
  Repair --> Ground
  Validation -->|Unresolved| Fallback["Validate a rule-based draft using existing evidence"]
  Fallback -->|Passing draft| Review
  Fallback -->|No safe draft| Partial["Partial or failed"]
  Partial --> End
  Review -->|Completion| End
  Review -. "Explicit approval of current reviewable revision" .-> Success["Successful and approved"]
  Success --> End
  Start -. "Cancel, supersede or reach deadline during execution" .-> Stop["Cancelled or failed with typed reason"]
  Stop --> End
```

| Boundary                    | Responsibility                                                                                                                                                                                                                                                                           |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Input and clarification     | Reuse Phase 3 normalization and the destination resolver. Clarification pauses without acquiring itinerary evidence. A corrected submission supersedes the prior revision and receives a fresh run ID and allowance.                                                                     |
| Coordinator                 | Reads normalized trip constraints and resolved destination metadata. Requests focused clarification or selects catalog, weather and directed FX operations.                                                                                                                              |
| Tool selection and evidence | Validate the full plan before dispatch, bind arguments to the trip, skip unnecessary weather or FX, and recheck tool output shape and provenance. Catalog cache hits reuse a verified snapshot for the exact search arguments.                                                           |
| Itinerary and repair        | Select catalog IDs, local slots and alternatives. Use structured evidence references and trade-off codes. Repair receives the same confirmed constraints and evidence plus the repairable hard issues and prior parsed proposal when available.                                          |
| Validation and fallback     | Validate references, attach catalog admission, and apply the Phase 3 validator. Count its actual calls into the budget calculator. If a repair fails or cannot run, rebuild from existing evidence when allowance remains and apply the same gate. Hard failures withhold the candidate. |
| Review                      | A complete passing draft awaits human review. An incomplete schedule or budget is labeled partial. `approve` requires the current run ID and revision in `awaiting_review`. Approval changes the in-memory status to `successful`. Saving and interactive review are Phase 5 work.       |

A simulated run can start three agent invocations, six domain executions, and one repair. The domain count covers resolver, evidence tools and actual budget calculations. The validator is the application acceptance gate. A serial graph, one active revision per planner instance and a 60-second deadline bound execution. Cancellation and supersession stop waiting for pending adapters and discard their late completions. One evidence-only fallback can run within the remaining time and tool allowance.

The returned state holds status, stage, revision, mode, run ID, bounded counters, normalized evidence, candidate, proposal metadata, validation and approval. It is serializable, and the controller, adapter closures and raw input stay outside it. Events carry run and revision IDs, node or tool names, start and completion, duration, outcome or error, and prompt version for agent calls. [Phase 4 prompt log](prompt-log.md) · [Phase 4 results](phase-4-handoff.md)

## Guest path

```mermaid
flowchart LR
  Input["Structured request"] --> Confirm["Normalize and confirm trip"]
  Confirm -->|Clarification required| Result["Guest result, evidence and run trace"]
  Confirm --> Acquire["Resolve and acquire bounded evidence"]
  Catalog["Catalog, weather and FX tools"] --> Acquire
  Acquire --> Build["Rank and schedule catalog activities"]
  Build --> Check["Validate constraints and recompute budget"]
  Check -->|Repairable| Repair["Rebuild once with the same evidence"]
  Repair --> Recheck["Revalidate"]
  Check -->|Finish| Result
  Recheck --> Result
```

| Boundary                                        | Responsibility                                                                                                                                                                                                                    |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/app/main.tsx`, `src/app/trip-form.ts`      | Capture and validate structured input and display source links, estimates, warnings and validation. Public weather and FX are opt-in.                                                                                             |
| `src/planner/input.ts`                          | Resolve a city ID or alias, normalize structured fields and return a confirmed trip or typed clarification. A duration requires a destination-local start date.                                                                   |
| `src/planner/coordinator.ts`, `evidence.ts`     | Run a local catalog search and fetch relevant weather and FX serially. Validate source identity, pairs, and date coverage. Preserve missing evidence for the builder.                                                             |
| `src/planner/itinerary.ts`                      | Rank eligible places and fill pace windows by local date. Uses estimated visit duration, proximity, variety and optional weather alternatives.                                                                                    |
| `src/planner/validate.ts`                       | Accept an untrusted costed draft and app-owned trip and evidence. Verify place identity and provenance, dates, windows, duration, alternatives and duplicate visits. Recompute costs and compare any supplied totals.             |
| `src/planner/correction.ts`                     | Make one evidence-only rebuild when a repairable hard issue or a budget adjustment warrants it. Revalidate before accepting the replacement.                                                                                      |
| `src/planner/guest.ts`                          | Connect the stages, keep evidence and outcomes in the shared `TripState`, and return structured events and a summary. Export the events and summary for telemetry. The state contains the trip and belongs in application memory. |
| `src/schemas/`, `src/tools/`                    | Provide Zod contracts, validated local data and provider adapters, shared integer-denominated budget calculations, and the existing revision envelopes.                                                                           |
| `src/agents/graph-smoke.ts`, `src/app/smoke.ts` | Preserve the fixture-driven Phase 1 proof and its offline regression tests.                                                                                                                                                       |

## Contract details

- **Trip** accepts structured dates or duration plus a start date. Natural-language text requests structured clarification. Confirmed requirements have exactly one city and absolute local dates. UTC midnight arithmetic advances date-only values independently of the browser timezone and daylight saving. Weather coverage uses the catalog's IANA timezone.
- **Money** uses non-negative safe integers in minor units. For the supported currencies, INR, USD, EUR, GBP, CHF, TRY and HUF, the contract uses two decimal places. Zero is explicit. Costs distinguish known, estimated range and unknown. A partial budget carries its known subtotal and missing categories. FX reference rates are positive decimal strings with up to 12 fractional digits and remain separate from money.
- **Evidence** includes bounded place IDs, coordinates and structured source provenance. Weather has one coverage record per requested date with an available, stale or unavailable status. Unavailable weather and FX carry reasons and omit measurements.
- **Agent decisions** are strict tagged alternatives for clarification or allowed tool selection. Phase 4 drafts and repairs share the itinerary role. Each has a distinct operation tag and carries place IDs, local slots, evidence references, trade-off codes and uncertainty flags. Costed draft data belongs to the application.
- **Run state** shares the Phase 1 evidence, candidate, validation, revision, approval and counter contracts. The Phase 3 guest path retains the normalized request in memory. The simulation omits original input from its serializable state.
- **Failures** use `{ ok: false, error: { code } }`. Tool and agent successes carry `ok: true` data. Error codes distinguish invalid input, unsupported destinations, unavailable data or inference, invalid responses, timeout, cancellation, storage failure and rejected constraints. Business outcomes such as incomplete budget and unavailable forecast coverage are explicit data states.
- **Approval and saving** bind user approval to a specific revision. A persisted version 1 itinerary requires approval, a passing validation record and agreement between the confirmed city and the draft. The storage envelope omits original request text.

Calendar validity, ordered ranges, amount representation, result tags and approval consistency are schema invariants. The guest validator checks business invariants against normalized evidence. A passing hard-constraint verdict can accompany a partial draft when coverage or estimates are incomplete. A known lower estimate above the budget is a hard failure. The workflow labels crossing or incomplete estimates as partial and retains them for review.

## Dependencies

React and React DOM render the shell. Zod provides runtime validation and inferred types. The simulated workflow uses the existing `@langchain/langgraph/web` entry point and pinned dependencies. The guest Vite entry uses the planner directly. TypeScript, Vitest, ESLint and Prettier provide local quality checks. The root lockfile records exact resolutions.

## Phase 2 data flow

```mermaid
flowchart LR
  Args["Typed tool arguments"] --> Validate["Shared Zod contracts"]
  Validate --> Catalog["Resolve destination or search local catalog"]
  Files["Versioned city and place JSON"] --> Catalog
  Validate --> Public["Weather and FX adapters"]
  Public <--> APIs["Fixed Open-Meteo and Frankfurter HTTPS routes"]
  Public <--> Cache["In-memory snapshots"]
  Validate --> Budget["Pure minor-unit budget calculation"]
  Catalog --> Result["Validated typed results"]
  Public --> Result
  Budget --> Result
```

- `src/tools/catalog.ts` validates both catalog files together. It checks six unique city IDs, coordinate ranges, city coverage, duplicate QIDs and normalized names within each city, source identity and scoped admission provenance. Search intersects the confirmed city with optional category, interest, setting, coordinate and price filters.
- `src/tools/weather.ts` and `src/tools/fx.ts` own provider response validation, bounded caches and normalization. They share response-size, deadline and rate-limit handling in `src/tools/public-data.ts`. Callers can inject a fetch implementation and clock for deterministic tests. The request helper is internal to the adapters.
- `src/tools/budget.ts` consumes a costed draft, confirmed budget, optional food and local transport lines, and FX snapshots. It is independent of React, graph execution and network adapters. Source amounts without usable FX stay attached to missing-cost entries.
- `src/schemas/tools.ts` exposes the argument/result schemas and the completed-tool envelope. Both planners count destination resolution, acquisition and each budget calculation against the six-tool limit. Guest planning reserves a budget slot before acquisition and prioritizes required conversion pairs when there is insufficient capacity for optional weather. Validation and revalidation have their own stage timings.

## Phase 6 evaluation and monitoring

The paired evaluation goes through the same guest and simulated entry points shown above. It supplies fixed offline provider fixtures and uses independent, scenario-specific criteria and the shared validator. Development and held-out inputs are external to the frontend and simulated agent prompts. [Evaluation rubric](../evaluation/rubric.md)

The workspace persists at most 20 anonymous run summaries in IndexedDB, with bounded structured events and explicit export and deletion. Every saved plan is revalidated at the storage boundary. A portable import clears approval and external snapshots before review. [Monitoring](monitoring.md) · [Security review](security-review.md)
