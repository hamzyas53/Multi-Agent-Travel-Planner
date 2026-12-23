# Evaluation v1.0.0

The same fixed synthetic inputs and public-data fixtures ran through the rule-based planner and the local LangGraph simulation. Simulated replies use the rule-based scheduler. Human usefulness, manual-planning time, and real model quality and usage were not measured.

| Split and mode          | Feasible completion | First-pass agent schema    | Accepted validation | Forecast outside horizon | Tool selection | p50 / p95 (ms) |
| ----------------------- | ------------------- | -------------------------- | ------------------- | ------------------------ | -------------- | -------------- |
| development / guest     | 18/18 (100.0%)      | Unavailable (0 applicable) | 18/18 (100.0%)      | 24/24 (100.0%)           | 40/40 (100.0%) | 4.72 / 9.42    |
| development / simulated | 18/18 (100.0%)      | 74/74 (100.0%)             | 18/18 (100.0%)      | 24/24 (100.0%)           | 40/40 (100.0%) | 12.90 / 18.36  |
| held-out / guest        | 14/14 (100.0%)      | Unavailable (0 applicable) | 14/14 (100.0%)      | 4/4 (100.0%)             | 20/20 (100.0%) | 5.40 / 8.59    |
| held-out / simulated    | 14/14 (100.0%)      | 35/36 (97.2%)              | 14/14 (100.0%)      | 4/4 (100.0%)             | 20/20 (100.0%) | 12.67 / 17.22  |

| Split and mode          | Complete | Partial | Rejected | Clarification | Unexpected failure | Invalid output |
| ----------------------- | -------- | ------- | -------- | ------------- | ------------------ | -------------- |
| development / guest     | 18       | 13      | 7        | 2             | 0                  | 0              |
| development / simulated | 18       | 13      | 7        | 2             | 0                  | 0              |
| held-out / guest        | 14       | 3       | 2        | 1             | 0                  | 0              |
| held-out / simulated    | 14       | 3       | 2        | 1             | 0                  | 0              |

See the [rubric](../rubric.md) for denominators and [JSON results](v1.json) for case outcomes, classifications, other metrics, timings and source metadata.
