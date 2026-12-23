# Final evaluation report

The planner meets nearly every software target that could be measured offline. The live model has had a small first trial, not a full evaluation. No people have rated the plans.

The numbers fall into three groups that should not be mixed:

| Group                    | What it measures                                                                            | Evidence                             |
| ------------------------ | ------------------------------------------------------------------------------------------- | ------------------------------------ |
| Rule-based planner       | The deterministic planner that visitors use by default                                      | 60 synthetic scenarios               |
| Simulated orchestration  | LangGraph routing, tool checks, repair and fallback, with agent replies from local fixtures | The same 60 scenarios                |
| Genuine model evaluation | Quality, cost and speed of a real language model                                            | Seven synthetic trips, a small trial |

## How it was run

- **Command:** `npm run evaluate`, on 23 December 2026 at 23:18 UTC.
- **Source:** commit `73b5acd` with the Phase 8 and live AI changes applied. The [results file](../evaluation/results/v1.json) records the commit and a fingerprint of the exact files.
- **Repeatability:** every result except timing matched the earlier Phase 6 run.
- **Machine:** Windows 11, AMD Ryzen 5 3500U, Node 26.13.1.
- **Data:** the real 156-place catalog, with fixed weather and exchange-rate responses. The network was blocked.

The [rubric](../evaluation/rubric.md) defines every numerator and denominator.

## Dataset

There are 60 synthetic scenarios: 40 for development and 20 held out. Together they cover all six cities, all seven currencies, one to seven days and one to six travelers.

| Scenario type                            | Development | Held-out |
| ---------------------------------------- | ----------: | -------: |
| Standard trip                            |           6 |        6 |
| Rain                                     |           6 |        2 |
| Dates beyond the forecast                |           6 |        2 |
| Unknown admission price                  |           6 |        1 |
| Impossible budget                        |           6 |        1 |
| Exchange rate unavailable                |           6 |        1 |
| Weather unavailable or malformed         |           0 |        2 |
| Too few places                           |           1 |        1 |
| Missing dates                            |           1 |        0 |
| Contradictory budget                     |           1 |        1 |
| Unsupported destination                  |           1 |        1 |
| Agent reply needs a repair               |           0 |        1 |
| Agent replies fail and need the fallback |           0 |        1 |
| **Total**                                |      **40** |   **20** |

The held-out scenarios do not appear in prompts or application code. They are public in this repository, so any future tuning needs a new held-out set.

## Results

| Metric                                         | Rule-based, development | Rule-based, held-out | Simulated, development | Simulated, held-out |
| ---------------------------------------------- | ----------------------: | -------------------: | ---------------------: | ------------------: |
| Feasible scenarios completed                   |                   18/18 |                14/14 |                  18/18 |               14/14 |
| Valid output structure                         |                   40/40 |                20/20 |                  40/40 |               20/20 |
| Agent replies valid on the first attempt       |          Not applicable |       Not applicable |                  74/74 |               35/36 |
| Accepted plans passing every hard rule         |                   18/18 |                14/14 |                  18/18 |               14/14 |
| All drafts passing every hard rule             |                   31/37 |                17/18 |                  31/31 |               17/17 |
| Correct tool selection                         |                   40/40 |                20/20 |                  40/40 |               20/20 |
| Budget matches the independent answer          |                   37/37 |                18/18 |                  37/37 |               18/18 |
| Attraction IDs that exist in the evidence      |                 336/336 |              173/173 |                260/260 |             162/162 |
| Unsupported structured facts (lower is better) |                   0/658 |                0/330 |                  0/533 |               0/313 |
| Dates beyond the forecast labeled as such      |                   24/24 |                  4/4 |                  24/24 |                 4/4 |
| Correct clarification request                  |                     3/3 |                  2/2 |                    3/3 |                 2/2 |
| Impossible budgets rejected                    |                     7/7 |                  2/2 |                    7/7 |                 2/2 |
| Planning time, median / 95th percentile (ms)   |            5.88 / 14.70 |         5.74 / 11.64 |          15.47 / 24.05 |       12.96 / 23.38 |

- **First-attempt replies, 35/36.** The one failure is a deliberately malformed fixture. This is not a model error rate.
- **All drafts, 31/37 and 17/18.** The rule-based planner shows its over-budget draft so the visitor can see the cost. It is marked as rejected and cannot be approved.
- **Matching scores between modes** are expected, because the simulated replies come from the rule-based scheduler. They show that the graph preserves the rules. They do not show that agents plan better.

### Outcomes, failures and fallback

Both modes had the same outcomes, and each matched the outcome declared for its scenario.

| Split       | Complete | Partial | Rejected | Clarification | Unexpected failure |
| ----------- | -------: | ------: | -------: | ------------: | -----------------: |
| Development |       18 |      13 |        7 |             2 |                  0 |
| Held-out    |       14 |       3 |        2 |             1 |                  0 |

Two held-out scenarios force the simulated workflow to recover. One repair out of two attempts succeeded. The other was designed to fail, and the rule-based fallback then produced a valid plan (1/1). These two cases show that the recovery path works. They are too few to estimate a rate.

## Tests and coverage

| Check                                              |                            Result |
| -------------------------------------------------- | --------------------------------: |
| Unit tests                                         |                    106/106 passed |
| Integration tests                                  |                    102/102 passed |
| Evaluation gate                                    |                        1/1 passed |
| Chrome workflows                                   | 12/12 passed, 1 benchmark skipped |
| Line coverage of graph, validation and budget code |                  99.23% (387/390) |
| Branch coverage of the same code                   |                  96.10% (296/308) |
| Published site, signed out                         |              4/4 scenarios passed |

The skipped browser test is an optional timing benchmark. At least 21 of the tests are adversarial. They cover malformed replies, invented places, weather and rates, altered source records, unsupported tools, arbitrary links, instruction-like text and tampered files.

## Speed

All of these are local planning times. None includes a model.

| Measurement                                    | Samples | Rule-based, median / p95 | Simulated, median / p95 |
| ---------------------------------------------- | ------: | -----------------------: | ----------------------: |
| Repeated runs in Node                          |      50 |          4.85 / 12.52 ms |         9.19 / 17.01 ms |
| Repeated runs in Chrome, local build (Phase 6) |      20 |           16.6 / 25.8 ms |          24.0 / 43.0 ms |
| Repeated runs in Chrome, live site (Phase 7)   |      10 |           17.5 / 21.1 ms |          37.8 / 44.3 ms |

On the live site, a fresh browser showed a usable form in 435.7 ms at the median and 952.7 ms at the 95th percentile (7 samples, Phase 7). The Phase 6 and 7 figures were not measured again, because the published files have not changed since Phase 7. Details are in the [performance report](performance-report.md) and [Phase 7 handoff](phase-7-handoff.md).

## Against the original targets

| Target                                           | Result                                         | Status                        |
| ------------------------------------------------ | ---------------------------------------------- | ----------------------------- |
| At least 90% of feasible trips completed         | 32/32 in each mode                             | Met offline                   |
| At least 95% of agent replies valid first time   | 109/110 with fixtures, 14/14 in the live trial | Met in a small live trial     |
| Every accepted plan passes the hard rules        | 64/64                                          | Met                           |
| Every date beyond the forecast is labeled        | 56/56                                          | Met                           |
| At least 90% correct tool selection              | 120/120 offline, 7/7 live tool plans accepted  | Met offline, small live trial |
| Local planning median under 1 second             | 4.85 ms and 9.19 ms in Node                    | Met                           |
| At least 40 unit and 20 integration tests        | 106 and 102                                    | Met                           |
| At least 15 adversarial tests                    | At least 21                                    | Met                           |
| At least 8 browser workflows                     | 12                                             | Met                           |
| At least 80% coverage of core code               | 98.54% statements, 96.10% branches             | Met                           |
| Full branch coverage of budget and safety checks | 98.27% in `budget.ts`, 97.93% in `validate.ts` | Not met                       |
| Median usefulness of at least 4 out of 5         | No people have rated the plans                 | Not measured                  |
| At least 50% time saved over planning by hand    | No manual baseline exists                      | Not measured                  |
| Live AI median 20 s or less, p95 45 s or less    | Median 5.0 s, slowest 6.2 s, 7 trips           | Met in a small live trial     |
| ₹0 spent                                         | ₹0                                             | Met                           |

## Live model trials

Seven synthetic trips ran through the app's real graph, the deployed Supabase function and GPT-OSS 20B on Groq. [Results file](../evaluation/results/live-trials.json)

| Trip                                     | Planned by          | Repairs |  Time | Tokens in / out |
| ---------------------------------------- | ------------------- | ------: | ----: | --------------: |
| Athens, 3 days, balanced                 | Rule-based fallback |       1 | 5.0 s |     3,237 / 387 |
| Budapest, 2 days, busy, US dollar budget | Model               |       0 | 2.9 s |     2,820 / 632 |
| Istanbul, 7 days, busy                   | Model               |       0 | 5.5 s |     3,233 / 812 |
| Naples, 2 days, balanced, indoors        | Model               |       0 | 3.4 s |     2,167 / 449 |
| Zurich, 4 days, relaxed                  | Model               |       0 | 3.6 s |     2,872 / 391 |
| Paris, 5 days, busy, pound budget        | Model               |       1 | 5.9 s |   6,517 / 1,257 |
| Athens, 2 days, relaxed, indoors         | Model               |       1 | 6.2 s |     3,791 / 575 |

- **All seven plans passed the hard rules and were ready for approval.** The model planned six. Four of those passed on the first attempt.
- In the first Athens trip, Groq's per-minute limit refused the repair, so the fallback finished the plan. Tokens for that trip exclude the refused call.
- The prompts went through three measured versions. Version 2 completed 3 of 5 trips with the model. Version 3 completed 4 of 7, and used too many tokens. Version 4 completed 6 of 7. [Prompt log](prompt-log.md)
- **These trips were used to improve the prompts,** so the result is optimistic. Seven trips cannot support a success rate. A proper evaluation needs new held-out trips.
- None of the seven trips includes admission prices. After this trial the reply size cap was lowered from 3,500 to 2,000 tokens to leave more room for repairs.

## Earlier feasibility call

In Phase 0 the owner ran one private feasibility check through Puter with a Nemotron model, using a synthetic Athens request. It returned valid tool-selection JSON in 964 ms, using 56 prompt and 17 completion tokens, with no reported charge. It ran outside this application. [Phase 0 report](phase-0-report.md)

## Limits of this evaluation

- **Admission prices are the largest gap.** None of the 32 feasible scenarios includes attraction admission in the budget. Only 7 of 156 places have a sourced price. A separate test planned 360 trips twice with a very high budget. With admissions included, 8 could be approved. Without them, all 360 could. The 100% completion rate therefore applies to trips that leave **Activities** out of the budget, or that happen to use the few priced places.
- The scenarios are synthetic and were written by the project. They show rule-following, not whether travelers would like the plans.
- Weather and exchange-rate values in the scenarios are invented fixtures.
- Timings come from one machine.
- The evaluation checks structured facts. It does not judge the wording of explanations.
