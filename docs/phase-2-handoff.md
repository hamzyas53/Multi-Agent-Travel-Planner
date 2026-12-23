# Phase 2 handoff

**Passed locally.** The six-city catalog contains 156 verified attraction identities and coordinate records, and all five tools pass their offline checks. The Phase 1 development and production browser smoke passed. Additional expenditure was **₹0**.

## Catalog coverage

| City      | Attractions | Sourced admission | Unknown admission |
| --------- | ----------: | ----------------: | ----------------: |
| Istanbul  |          26 |                 1 |                25 |
| Budapest  |          23 |                 1 |                22 |
| Naples    |          25 |                 1 |                24 |
| Athens    |          29 |                 1 |                28 |
| Zurich    |          23 |                 1 |                22 |
| Paris     |          30 |                 2 |                28 |
| **Total** |     **156** |             **7** |           **149** |

Every city meets the 20–30 attraction target. Each record has a Wikidata QID, entity revision, source URL, retrieval time and WGS84 coordinates. The catalog checks unique IDs and city-scoped names, supported city references, coordinates within the documented coverage rectangle, and scoped provenance for all sourced admission. The structured Wikidata data is CC0. Official links support seven dated admission facts, including three zero-price offers scoped to named collections or exhibitions. Visit durations are estimates. [City data](../data/cities.json) · [Place data](../data/places.json) · [Source policies and collection notes](../data/provenance.md)

## Tool contracts

| Tool                  | Arguments                                                                                                               | Result                                                                                                                                                                                                                                                 |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `resolve_destination` | `query`, a city name or supported alias                                                                                 | Canonical city ID, IANA timezone, city coordinates and local currency. Unsupported or ambiguous inputs return a corresponding error.                                                                                                                   |
| `search_places`       | `cityId`, `categories`, `limit` (1–30) and optional `interests`, `setting`, `priceStatus`, `bounds`                     | Ordered catalog records. Filters combine by intersection. Search ranks distinct interests matched, then numeric QID. A successful empty array indicates no match.                                                                                      |
| `get_weather`         | `cityId`, inclusive destination-local `dates` and optional matching city `coordinates`                                  | Daily low/high Celsius and maximum precipitation probability with provider and retrieval timestamps when present. Each requested date is available, stale or unavailable with a reason. Past and out-of-horizon dates are explicitly outside coverage. |
| `get_fx_rate`         | `base` and `quote` from INR, USD, EUR, GBP, CHF, TRY and HUF                                                            | Available or stale decimal reference rate with a reference date and source, or typed failure/unavailability. Multiply one unit of base by the rate to get units of quote. Identity uses a locally derived rate of 1.                                   |
| `calculate_budget`    | Shared costed `draft`, confirmed `constraints`, directed FX `rates`, and optional `foodCosts` and `localTransportCosts` | Category and total ranges, remaining budget and overage for a complete estimate. Incomplete results carry a subtotal range, missing categories and entry-level reasons.                                                                                |

The functions reuse the Phase 1 tool contracts. Invalid arguments use `invalid_input`. Weather carries provider failures alongside per-day coverage. FX returns typed failures for timeouts, rate limiting and upstream access failures when usable cached evidence is absent. Malformed FX responses return `invalid_response`. Prices and rates remain tied to their observed source dates. FX snapshots support planning estimates. The weather timestamp records retrieval because the endpoint does not supply a publication timestamp for each daily aggregation. [Catalog](../src/tools/catalog.ts) · [Weather](../src/tools/weather.ts) · [FX](../src/tools/fx.ts) · [Budget](../src/tools/budget.ts) · [Tool contracts](../src/schemas/tools.ts) · [Technical decisions](decisions.md)

## Real public API observations

Three credential-free GETs ran between **01:17:03 and 01:17:05 UTC on 2026-12-23**. All returned HTTP 200 and `Access-Control-Allow-Origin: *` when sent a synthetic GitHub Pages origin. These are historical observations.

| Request                                  | Observed response                                                                                                           |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Open-Meteo `/v1/forecast` for Paris      | Europe/Paris, 16 dates from 2026-12-23 through 2027-01-07, low/high in °C and daily maximum precipitation probability in %. |
| Frankfurter v2 `/v2/rate/TRY/HUF`        | 6.6452 HUF per TRY with reference date 2026-12-23.                                                                          |
| Frankfurter v2 `/v2/rates` with EUR base | Returned CHF, GBP, HUF, INR, TRY and USD. INR carried reference date 2026-12-22. The other quotes carried 2026-12-23.       |

The weather check used the non-commercial endpoint. Its documented limits are 600 calls/minute, 5,000/hour, 10,000/day and 300,000/month. Weather data requires CC BY 4.0 credit. Frankfurter documents abuse rate limiting, caching guidance and no daily or monthly quota. The sample confirms the seven currencies and a cross-pair. The remaining pair combinations and deployed browser access were outside this sample. [Open-Meteo forecast documentation](https://open-meteo.com/en/docs) · [Open-Meteo terms](https://open-meteo.com/en/terms) · [Frankfurter v2](https://frankfurter.dev/)

## Verification

| Check                                            | Result                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phase 1 baseline on Node 26.13.1 and npm 11.20.0 | Lint, formatting, strict types, **51/51 tests**, and production build passed before implementation.                                                                                                                                                                                                                                                                                 |
| Phase 2 local checks                             | `npm run lint`, `npm run format:check`, `npm run typecheck`, `npm test` and `npm run build` passed.                                                                                                                                                                                                                                                                                 |
| Offline tests                                    | **104/104 across 7 files**. The 53 added cases cover catalog validation, aliases and ambiguity, search filters and ranking, provider response shapes, dates, cache freshness, rate limiting, timeout and budget arithmetic and overflow. Network cases use synthetic responses. Catalog tests also load the versioned release dataset. Line and branch percentages were unmeasured. |
| Phase 1 browser regression                       | Chrome 159.0.8154.113 passed development and production at the test subpath. Both exercised a valid request, unsupported city, malformed JSON and clarification with zero external browser requests.                                                                                                                                                                                |
| Production bundle                                | The Vite build passed and retained the existing large-chunk advisory. The lazy graph chunk is 1,003.36 kB minified (271.26 kB gzip).                                                                                                                                                                                                                                                |
| Repository and CI                                | Local checks passed with the root lockfile and pinned versions. Hosted CI remains pending.                                                                                                                                                                                                                                                                                          |

## Graphify

Local graph report (local only, `graphify-out/phase-2/GRAPH_REPORT.md`) · Graph JSON (local only, `graphify-out/phase-2/graph.json`) · Interactive graph (local only, `graphify-out/phase-2/graph.html`) · Source snapshot (local only, `graphify-out/phase-2/source-snapshot.json`)

Graphify 0.9.132 refreshed the local AST graph on **2026-12-23 at 01:24:23.674 UTC**. It indexed the Phase 2 working tree based on revision `51d4455b80ef361ffe90442c260d80befdd4878b`. The manifest-ordered working-tree SHA-256 is `a8cbe2eeb31a0f01a4575a6b14fdc9c9e0c6706aaef1bfcf168b48ef1aed624a`. The artifacts are ignored by Git.

The report contains **293 nodes, 587 edges and 11 communities** with zero model tokens. Automatic skill refresh and model-based community naming were disabled. The code-only extractor reported 32 inputs and five JavaScript or TypeScript files with no extracted symbols. The JSON catalog is validated by Zod and the catalog tests. Diagnostics found zero missing/dangling endpoints, duplicate edges or self-loops. Phase 0 and local working files were excluded.

## Phase 3 readiness

The validated tools are ready for the deterministic planner. Start by using catalog IDs to build bounded schedules, handling missing prices and stale weather or FX as explicit evidence, and then add the itinerary constraint validator. Several landmarks share sites or tickets. Use those relationships to avoid duplicate visits and double-counting.

Admission coverage is thin and all hours remain unverified. For a useful guest itinerary, prioritize representative sourced admission and venue-access checks plus budget inputs for food and transport. Weather and FX live observations establish sample-scale endpoint behavior. Hosted inference, deployment, browser persistence and full workflow acceptance remain later milestones. Phase 3 work has not begun.
