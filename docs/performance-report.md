# Performance report

Phase 6 took the bundle and Chrome measurements. Phase 8 repeated the Node measurements on 23 December 2026, because it regenerated the evaluation results. The live AI change adds a small script that loads only in that mode, and does not change the Phase 6 measurements below. Live AI timings are in the evaluation report. [Final evaluation report](evaluation-report.md)

Measured on Windows 11 x64, build 22631, with an AMD Ryzen 5 3500U, eight logical CPUs, Node 26.13.1, npm 11.20.0, and Chrome 159.0.8154.113. All numbers are application measurements for local data and synthetic fixtures. Live public-data latency and model inference were not measured.

## Production bundle

| Vite asset                | Phase 5 baseline, minified / gzip | Phase 6, minified / gzip |
| ------------------------- | --------------------------------: | -----------------------: |
| Main JavaScript           |                480.48 / 133.93 kB |       483.58 / 134.91 kB |
| Lazy LangGraph JavaScript |              1,002.66 / 270.59 kB |     1,002.79 / 270.69 kB |
| Workspace CSS             |                   12.00 / 3.58 kB |          12.00 / 3.58 kB |

The graph chunk remains the largest download. The main page keeps it lazy, and guest execution works when the chunk fails to load. The final build retains Vite's chunk-size advisory. The added test tooling is outside the production bundle.

## Warm Node measurements

`npm run evaluate` performs five warm-up iterations and records 50 samples per task on a fixed feasible development case. It uses bounded local weather and FX stubs and excludes case scoring. The graph runner is retained between samples, so its validated catalog cache can hit. The mixed-scenario timings in the evaluation results use fresh planners and adapters per case. Durations use `performance.now()` in milliseconds and nearest-rank percentiles.

| Operation                                       |   n | p50 (ms) | p95 (ms) |
| ----------------------------------------------- | --: | -------: | -------: |
| Rule-based planning                             |  50 |     4.85 |    12.52 |
| Fixture LangGraph                               |  50 |     9.19 |    17.01 |
| Catalog search                                  |  50 |    0.242 |    0.511 |
| Minor-unit budget calculation                   |  50 |    0.044 |    0.050 |
| Constraint validation with budget recomputation |  50 |    0.871 |    2.512 |

Both warm planner p50 values are below the proposed **1,000 ms** target. See [the evaluation JSON](../evaluation/results/v1.json) for all samples and measured split results.

## Chrome measurements

Reproduce on an installed Chrome after `npm run build`:

```powershell
$env:TRAVEL_BROWSER_BENCH = '1'
npm run test:browser
```

Cold startup uses 20 fresh browser contexts against production preview. The form-visible timing is recorded when Playwright observes the usable submit button. The browser process is reused, so this series excludes Chrome launch time. Warm production planning and frame sampling exclude five initial runs per mode. The request-to-result time covers form submission, planner execution and the review status rendered by React. The frame-gap sample records the worst observed animation-frame interval around each run. IndexedDB uses the actual save and list functions from the development build, with one approved record per sample and deletion outside the measured interval. [Raw browser samples and asset fingerprints](../evaluation/results/browser-performance.json)

| Operation                               |   n | p50 (ms) | p95 (ms) |
| --------------------------------------- | --: | -------: | -------: |
| Cold DOMContentLoaded                   |  20 |   180.20 |   209.50 |
| Cold usable form observed               |  20 |   353.80 |   393.30 |
| Warm rule-based planning                |  20 |    16.60 |    25.80 |
| Warm fixture simulation                 |  20 |    24.00 |    43.00 |
| Rule-based longest frame gap            |  20 |    16.70 |    16.80 |
| Simulated longest frame gap             |  20 |    16.60 |    16.90 |
| IndexedDB save approved itinerary       |  20 |     3.40 |     4.20 |
| IndexedDB read and revalidate itinerary |  20 |     3.40 |     4.50 |

Chrome recorded zero tasks of 50 ms or longer during the 40 timed warm planning intervals. The two warm production execution modes also met the sub-second p50 target.

The sample size and single machine characterize the local demo. No time-saving claim, external network benchmark, production optimization, or model-latency figure was established.
