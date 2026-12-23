# Phase 0 verification report

**Overall status: PARTIALLY PASSED. The full acceptance gate is blocked.** Local browser and failure-handling tests passed, the external services supplied the required sample data, and the owner completed a genuine private Puter smoke. Exact per-call free-credit overhead and the signed-out owner-funded Worker gates remain open. The scope baseline was the full 562-line v0.3 scoping document.

## Verification matrix

| Objective | Status | Evidence |
| --- | --- | --- |
| 1. Environment and documentation | PASS | Windows, Node 26.13.1, npm 11.20.0, Git 2.56.1.windows.1 and Chrome 159.0.8154.108. Git reached a public GitHub repo via `ls-remote`. GitHub CLI was absent. Vite and LangGraph package engines fit the tested Node version. Account-specific eligibility gates are tracked under Puter. |
| 2a. Model identifiers, public prices and capability audit | PASS | Both exact free IDs and $0 input/output rates verified on public sources. Nemotron's inspected endpoint did not advertise JSON-schema enforcement and showed poor recent availability. Server-validated structured selection is the candidate contract. |
| 2b. Genuine private inference | PASS | Owner-supplied smoke output at 2026-12-22 21:22:06.328 UTC returned a valid Athens tool selection in 964 ms. Puter reported 56 prompt tokens, 17 completion tokens and 0 microcents. Matching Nemotron rows in Usage show zero credits. The response omitted the served model ID, so the exact model name comes from the pinned request and matching account usage. |
| 2c. Exact private-call free-credit overhead | BLOCKED | Displayed monthly balance was 999 in both snapshots. Account-wide request and egress credits increased by 0.13 at displayed precision in total. The supplied snapshots lack enough granularity and timing to attribute that increase to the single request. |
| 3a. Narrow Worker contract and local quota policy | PASS | Mock-only Puter router bundle compiled. A 24-request test admitted 1 and denied 23 with assumed atomic storage. A loopback HTTP test admitted 1 of 13 requests, including a clean browser and 12 direct clients. Tests covered blocked origins, oversized streamed bodies, fail-closed quota errors, disable and upper-bound behavior after model failure. |
| 3b. Hosted reservation using Puter KV | FAIL | The KV reference explicitly rules out unique reservations across locations for both `incr` and conditional creation. The local mock supplied a stronger storage guarantee. The public recipe and available repository source do not establish that guarantee for the hosted deployment. |
| 3c. Hosted mock and signed-out owner-funded inference | BLOCKED | Hosted costs, immediate disable, CORS/auth and owner attribution remain unverified. The project owner indicated readiness to approve one signed-out call once the prerequisites pass. No Worker was deployed for the experiment. |
| 3d. Signup-free live inference via a temporary Puter guest | BLOCKED | In a fresh headless Chrome context, the documented temporary-account request opened a sign-in popup with no guest option detected and timed out at 2026-12-22 21:44:56 UTC. In fresh headed Chrome, one popup opened and the preflight returned a generic failure at 21:46:34 UTC. Neither run verified a temporary account and its eligible allowance. Zero guest model requests were submitted. |
| 3e. Supabase candidate database mechanism | PASS | Tested the migration on local PostgreSQL 18.7. Eight independent SQL sessions contended on the same row. Exactly one acquired a mock inference reservation and seven received quota responses. A committed disable rejected all queued reservations, and re-enabling did not reset the spent attempt. Anonymous and authenticated roles could not reserve directly. |
| 3f. Hosted Supabase and signup-free live AI | BLOCKED | The SQL test did not use hosted Supabase or the Edge runtime. Provider-account eligibility, hosted credentials, signup-free response, and end-to-end usage and cost remain unverified. |
| 4. LangGraph browser feasibility | PASS | Type check and Vite production build passed. Real Chrome loaded the project subpath, serialized the typed checkpoint after the tool, restored after reload and terminated all three routes. No incompatible Node-only dependency was exercised, no Node polyfill was configured, and the graph check made no external requests. |
| 5. Public data services | PASS | Open-Meteo returned a 16-day Athens forecast. Frankfurter returned all 42 directed currency pairs. Wikidata returned geocoded attraction records for all six cities. Measured pulls were cross-origin and credential-free. |
| 6a. Static build and free Pages/Actions feasibility | PASS | Pages and Actions public-repo eligibility verified in docs. Chrome loaded relative static assets under a repository-like path. The static artifact contains neither the private smoke page nor the Worker entry. |
| 6b. Hosted Pages/Actions smoke | NOT TESTED | No public repository was created, workflow triggered or Pages site deployed. Hosting validation used a production artifact and local preview. |
| 7. Failure and fallback | PASS | Mock suite covered 402, 429, model unavailability, Worker HTTP/network failure, public API failure and unsupported forecast date. Guest returned a deterministic draft, with zero inference calls on data/forecast failures and at most one on model/Worker failures. |
| Additional paid expenditure | PASS | ₹0 observed. The account shows Free and the returned inference charge is zero. Exact free-credit consumption remains open under 2c. |

[Free-tier audit and official sources](free-tier-audit.md), [Vite requirements](https://vite.dev/guide/), [LangGraph browser package export](https://github.com/langchain-ai/langgraphjs/blob/main/libs/langgraph-core/package.json)

## Browser evidence

The valid path ran `coordinator → tool → itinerary`. The repair path added `repair → itinerary` exactly once and selected the permitted fixture. The fallback path hit the same repair bound and ended at `guest`. All three restored the saved state after a page reload and continued from the itinerary node. The browser storage used for the spike was sessionStorage. The main minified chunk was 1,314.89 kB (364.25 kB gzip), above Vite's 500 kB advisory threshold. This is a bundle-size finding for the implementation phase.

## External data evidence

The weather and FX probes finished at 2026-12-22 20:58:26 UTC. After an English Wikipedia title-based lookup produced a Naples mismatch, the targeted Wikidata retry queried stable item IDs and finished at 21:00:08 UTC. It returned the following sample coordinates, rounded here for readability.

| City | Attraction | Coordinates |
| --- | --- | --- |
| Istanbul | [Hagia Sophia, Q12506](https://www.wikidata.org/wiki/Q12506) | 41.00833, 28.98000 |
| Budapest | [Hungarian Parliament Building, Q11819](https://www.wikidata.org/wiki/Q11819) | 47.50694, 19.04556 |
| Naples | [Naples National Archaeological Museum, Q637248](https://www.wikidata.org/wiki/Q637248) | 40.85361, 14.25056 |
| Athens | [Acropolis of Athens, Q131013](https://www.wikidata.org/wiki/Q131013) | 37.97167, 23.72611 |
| Zurich | [Kunsthaus Zürich, Q685038](https://www.wikidata.org/wiki/Q685038) | 47.37028, 8.54806 |
| Paris | [Eiffel Tower, Q243](https://www.wikidata.org/wiki/Q243) | 48.85830, 2.29448 |

The sample covers location and item identity. Opening hours, pricing, visitability details and the scope’s 20–30 places per city require Phase 2 source curation.

## Phase gate

The owner chose to hold Phase 1 until signup-free live AI is verified. Puter KV is unsuitable as the reservation authority under its published cross-location limitations. The Supabase candidate has a locally verified database mechanism and still needs a hosted mock and an eligible inference route. The independent deterministic guest planner remains available in the scope as a fallback.
