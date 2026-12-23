# Local run monitoring

The execution timeline and local history use strict [event and summary schemas](../src/schemas/run.ts). The IDs are random per run. UTC timestamps record when work started or finished. A finished event carries elapsed milliseconds and an enumerated outcome or error category. The stage and optional tool identify the work. Simulated role events include the relevant prompt version. Validation records pass/fail and the normalized failure category. Correction and fallback events record the observed outcome.

The workspace shows successful, partial, failed and cancelled run counts, plus median and p95 run duration. Export monitoring JSON adds tool and stage failure counts and the bounded run summaries with their recorded events. A cancelled run includes events observed before cancellation and the terminal cancellation status. A started event can have no matching completion when the user interrupts work. Cache hits have timeline events and are excluded from execution totals.

## History, export and deletion

- IndexedDB retains the latest **20** run summaries per browser origin in the existing workspace database. The schema allows up to **96** events per summary. Existing v1 summaries without events still load. Metrics cover the records currently present in that browser, so a small history gives a coarse percentile.
- Open **Recent local runs** in **Saved itineraries**. **Export monitoring JSON** makes a local file. **Clear monitoring history** deletes those records. Saved itineraries and the draft checkpoint remain available. An already exported file stays on disk until the user removes it.
- Storage errors leave the in-memory itinerary available for export. Cancellation immediately prevents a late result from replacing the draft. Persisted monitoring data contains no trip constraints, raw prompts, raw traces, private reasoning, provider bodies, credentials, personal identifiers, or visitor location. The simulation reports actual application timing with `usage: null`.

## Reading failure counts

Group by event tool or stage and normalized error category. A single run can contribute multiple failed events. A valid partial plan and a timeout remain distinct. The completed run classification describes planning through review readiness. Human approval and storage changes use their own workflow messages, and browser storage failures may prevent recording or exporting history.

Monitoring uses browser-local data and no third-party analytics. It is an operational aid for the local demo. It does not establish a production service-level measure.
