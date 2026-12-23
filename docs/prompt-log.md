# Phase 4 prompt log

| Version                                 | Role                                | Specification SHA-256                                              |
| --------------------------------------- | ----------------------------------- | ------------------------------------------------------------------ |
| [planner_v1](prompts/planner-v1.md)     | Coordinator                         | `71a3a57eed86d560a5f7d99a39c0eff309f9310d2f1296cac091302d6e38f0cf` |
| [itinerary_v1](prompts/itinerary-v1.md) | Itinerary agent, initial draft      | `7032fe2e472f76a2912691f3890fcb78de45daa81c7c492919680757469e5e48` |
| [repair_v1](prompts/repair-v1.md)       | Itinerary agent, bounded correction | `962efdca5df6236664ee4d165ed402ef4b6df713183e0bdb217ddb56810e668d` |

Hashes cover each Markdown file encoded as UTF-8 with LF newlines. The specifications are versioned independently of the runtime response schemas. Graph events carry version identifiers. The fixture executors return local objects and never read or send these prompt files. Revise future behavior under a new version and record the reason, hash, and observed contract or evaluation results.

## Design rationale

The coordinator sees confirmed constraints and destination metadata and returns a strict clarification or data-operation plan. Deterministic input processing handles obvious ambiguity, unsupported cities and invalid fields before dispatch. The itinerary agent sees retrieved evidence and returns IDs, slots, alternative IDs, evidence references and uncertainty flags. Three trade-off codes cover local windows, indoor visits in rain and affordability as a planning goal. The application renders the explanation and verifies rain or FX references.

The repair operation uses a separate version and response tag for a full replacement under the same constraints. It receives only previously gathered evidence, actionable issues and the prior parsed proposal when available. Hard acceptance remains with the Phase 3 validator. Strict shapes exclude agent-supplied totals, prices, rates, forecast values, hours, free-form factual explanations, links, arbitrary instructions and approval.

## Fixture-based results

| Check                   | Result                                                                                                                                                                                                                                                                            |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Published JSON examples | Five examples passed across three version checks. [Prompt example tests](../tests/unit/prompt-examples.test.ts)                                                                                                                                                                   |
| Simulated graph         | 34 integration cases passed, including clarification and resumption, rainy weather, unknown admission, unavailable FX, low budgets, wrong IDs, conflicting windows, and missing evidence. [Simulation tests](../tests/integration/simulated.test.ts)                              |
| Adversarial replies     | Unsupported tools, URL and money fields, malformed arguments, fabricated references and excessive calls were rejected. Repairs reentered validation once. The graph returned a checked fallback or withheld the draft. [Simulation tests](../tests/integration/simulated.test.ts) |

These tests measure schema compatibility, routing and deterministic checks using synthetic responses. They provide no live prompt-following, usefulness, tool-selection accuracy, latency, token usage or inference cost measurement. Future prompt evaluation needs separate held-out inputs, real outputs and human usefulness ratings.
