# Phase 0 handoff

**Status: partially passed.** The private owner-authenticated smoke passed and returned valid Athens tool-selection JSON in 964 ms at a reported model cost of zero. See the [verification matrix](phase-0-report.md), [free-tier audit](free-tier-audit.md) and [decisions](decisions.md). This workspace contains feasibility spikes only.

## Reproduce the completed checks

Use Node 26.13.1 and npm 11.20.0. Browser checks use installed Google Chrome and an isolated Playwright context. Run from the workspace root.

```powershell
Set-Location -LiteralPath 'phase-0'
npm ci --ignore-scripts --no-audit --no-fund
npm test
npm run build
npm run build:worker
npm run test:browser
```

Run `npm run test:data` separately to make the one-off anonymous public data probes. The harness issues at most nine GETs with an eight-second deadline per request and no automatic retry. `npm run test:data -- --places` runs just the Wikidata batch. Avoid adding the live data probe to ordinary CI.

| Commands executed | Observed result |
| --- | --- |
| `node --version`, `npm --version`, `git --version`, `gh --version`, `git rev-parse --is-inside-work-tree` | Node, npm and Git available. GitHub CLI absent and workspace outside a Git repo. |
| `git ls-remote https://github.com/langchain-ai/langgraphjs.git HEAD` | Public GitHub read passed. |
| `npm view ...`, `npm install --ignore-scripts --no-audit --no-fund --fetch-retries=0 --cache '../.local/npm-cache'`, `npm ci --ignore-scripts --offline --no-audit --no-fund --cache '../.local/npm-cache'`, `npm ls --prefix phase-0 --depth=0` | The sandbox denied the first registry requests. Approved package reads and install succeeded. A clean offline installation from the lockfile passed. |
| `npm test` | 8/8 passed. The private fixture checks authorization guards, exact model/provider, one attempt and sanitized usage extraction. Worker checks include one admission across 24 concurrent requests (12 direct) and seven injected fallback cases. |
| `npm test` after adding the temporary-guest harness | 10/10 passed. New tests cover the guarded single attempt and rejection of existing, permanent or subscribed sessions, missing allowance and unverified pricing. |
| `npm run build` and `npm run build:worker` | Type check, static Vite build and mock-only Puter IIFE succeeded. The main browser chunk crossed Vite's default advisory threshold. |
| Rebuilt Worker bundle loaded in a local Node VM | The registered handler returned 503 by default, 200 once after enabling, 429 on the next attempt, and 503 after disable. A stub that rejected any access to `me.puter.ai` was never accessed. The KV fixture was local. |
| `npm run test:browser` | Chrome 159.0.8154.108 passed all three reload/restore routes and actual loopback HTTP mock checks. The mixed browser/direct test returned one 200 and twelve 429s. Disable returned 503 before any attempt and again after the quota test. |
| `npm run test:data`, then `npm run test:data -- --places` | Weather passed, 42/42 directed FX pairs passed, first Wikidata title lookup failed on Naples, and the corrected single batch verified 6/6 cities. |
| `graphify --help`, then `python -m graphify extract . --code-only`, `python -m graphify cluster-only .` and `python -m graphify export html` | The installed launcher failed. A workspace-local Graphify 0.9.132 recovery produced 100 nodes, 144 edges and 14 communities from 14 code files. |
| Owner's private loopback smoke | One valid OpenRouter/Nemotron free-route result on Puter Free with 56 prompt tokens, 17 completion tokens and zero reported model charge. The dashboard showed a stable displayed balance of 999. Aggregate billing rows cannot establish total credits for the individual call. |
| `node scripts/guest-smoke.mjs` and `node scripts/guest-smoke.mjs --headed` | Both used fresh Chrome contexts and opened one Puter popup apiece. Headless showed a sign-in prompt and timed out. Headed returned a generic preflight failure. Zero guest inference requests were submitted. Subsequent production build passed and excluded the guest harness. |

## Files

| Path | Purpose |
| --- | --- |
| `phase-0/package.json`, `package-lock.json`, `tsconfig.json`, `index.html` | Isolated npm project, pins, strict type check and static entry. |
| [phase-0/browser](../phase-0/browser) | Typed mocked graph, React controls for checkpoint save/restore and error-to-guest exercise. |
| [phase-0/worker](../phase-0/worker) | Mock-only Puter entry, request boundary, one-shot quota policy, tests and bundle configuration. |
| [phase-0/inference](../phase-0/inference) | Private owner and temporary-guest loopback harnesses and fake-SDK tests. The normal static build excludes the harnesses and Worker. |
| [phase-0/scripts](../phase-0/scripts) | Headless browser check, loopback HTTP fixture and opt-in public-data probes. |
| [Supabase migration](../phase-0/supabase/migrations/202612220001_inference_gate.sql), [local proof](../phase-0/supabase/inference.test.mjs) | Server-only reservation RPC, disabled by default, and multi-session Postgres test with mocked inference. |
| `.gitignore`, `.graphifyignore` | Exclude caches and generated outputs from version control and sensitive or generated files from graph extraction. |
| [docs](.) | Audit, verification report, decisions and handoff. |

## Local dependency graph

[Graph report](../graphify-out/GRAPH_REPORT.md), [graph JSON](../graphify-out/graph.json), [HTML view](../graphify-out/graph.html). Refreshed from the Phase 0 working tree on 2026-12-22 at 21:59 UTC, with 118 nodes, 174 edges, 10 communities and no Git revision because the workspace is uninitialized. The guest code calls the shared bounded smoke runner. Graphify lacks a local SQL parser and omitted the Supabase migration. It also extracted no symbols from the Worker build config or the PostgreSQL launcher. Verify the schema and lock behavior through the source and the PostgreSQL test. Generated files and the recovered Graphify package are ignored by version control.

The CLI automatically refreshed two user-scope Graphify skill copies on its first invocation. Their original files and version stamps were restored from backups, and the reference files matched the previous package. The first clustering pass also attempted CLI-based naming and exited for lack of authentication. The final run disabled both automatic refresh and model naming with `GRAPHIFY_NO_AUTO_REFRESH=1` and `GRAPHIFY_BACKEND=none`. Extraction and the final report recorded zero model tokens. Reuse both flags on future local refreshes.

## Account and deployment actions still required

1. Keep the existing private inference result as evidence. If Puter exposes a settled, more precise per-app usage breakdown for the existing loopback app, capture its request and egress counters with timestamps and no identifiers. Otherwise ask Puter if it can isolate overhead for the recorded request and leave exact free-credit consumption unknown. A second model call is unnecessary to prove genuine inference. [Puter monthly usage](https://docs.puter.com/Auth/getMonthlyUsage/), [chat response](https://docs.puter.com/Objects/chatresponse/)
2. Puter’s reference rules out using `kv.incr` or `set(..., { onlyIfAbsent: true })` to issue a unique one-shot reservation across locations. Keep the generated bundle mock-only. A hosted test should use a documented, supported reservation and disable mechanism for the account and actual routing, with verified costs for deploy, request, egress, storage and teardown. The unauthenticated rate endpoint returned 401, and the standalone Worker terms and account-specific costs remain unresolved. [Puter KV reference](https://docs.puter.com/KV/set/#writing-only-if-absent), [Puter quotas](https://docs.puter.com/rate-limits-and-quotas/), [create Worker](https://docs.puter.com/Workers/create/)
3. If a qualifying mechanism is available, use an isolated namespace and an approved test origin to stage a mock-only Worker. Check runtime compatibility, stop-switch visibility and exactly one admission under bounded concurrent HTTP calls across independent invocations, including direct requests. Capture app-level usage around each operation. The current mock counter and enable flag are fixtures for local tests. [Worker router](https://docs.puter.com/Workers/router/)
4. The owner indicated readiness to approve one signed-out live test. Obtain final approval after the hosted gates pass. Use one fixed request and one reserved attempt. In a fresh browser session on the approved origin, capture preflight/POST status and CORS headers, absence of a Puter auth prompt, validated AI response, latency, owner usage evidence and settled cost. Disable immediately after the test, verify disabled behavior, then remove the temporary Worker. In-flight work may still settle. [Worker router](https://docs.puter.com/Workers/router/), [delete Worker](https://docs.puter.com/Workers/delete/)

Provider questions for resuming the experiment:

> Does Puter Free offer a supported way for a standalone public Worker to enforce one global attempt across all locations and to disable new attempts immediately? The KV set reference warns that both conditional creation and increment can fail to provide unique reservations across locations. If another mechanism is supported, can a bounded mock deployment, its requests, egress, storage and removal all use only the recurring free allowance, and which terms govern standalone Worker deployment?

Only sanitized numbers from the supplied account snapshots were written into the workspace. The snapshots themselves were kept out of the repository because they include an account identifier.

## Confirmed choices and limitations

React 19.3.1, TypeScript 7.1.2, Vite 8.4.5, LangGraph 1.8.2 via its browser export and Zod 4.6.7 are verified in the isolated spike. Keep the intended public GitHub Pages topology with standard Actions runners, Open-Meteo, Frankfurter v2 and a curated Wikidata-derived catalog. Puter remains conditional. There is no hosted CI result, hosted concurrency proof, fresh signed-out AI result or real recorded replay. The test graph's fixture and sessionStorage checkpoint cover state restoration. Production IndexedDB and the catalog quality target remain later-phase work.

## Phase 1 recommendation

The owner chose to hold Phase 1 until signup-free live AI is verified. Before repeating the temporary guest probe, ask Puter whether `attempt_temp_user_creation` is supported on external origins for new guests and whether those sessions can use the exact zero-priced Nemotron model through OpenRouter on the recurring free allowance. One follow-up clean-browser smoke can then verify no permanent signup, isolated guest usage and a successful validated response. The finalized scope leaves Phase 1 deliverables unassigned. Once the gate passes, obtain its brief and reuse the verified browser build and fallback.

## Supabase follow-up

The migration and test use only a fresh loopback PostgreSQL cluster. From the workspace root on Windows, reproduce the database check with:

```powershell
npm install --prefix .local/supabase-pg --ignore-scripts --no-audit --no-fund @embedded-postgres/windows-x64@18.7.0-beta.19 pg@8.23.1
.\phase-0\supabase\verify.ps1
```

The test confirmed contention with `pg_stat_activity` before committing both the enable and disable transactions. An owner can stop queued and new reservations by committing the disable change. Work that received a reservation before the disable commit may complete. The one-shot counter is retained when re-enabling, so toggling the switch cannot issue another attempt. The test uses the database directly and mocks the response after admission. Supabase Edge routing, public HTTP behavior, a live API key and signup-free inference remain open. The temporary database process was stopped after testing. The existing Phase 1 hold still applies.
