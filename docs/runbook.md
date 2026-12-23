# Release runbook

## Reproduce and redeploy

Use the pinned Node and npm versions, root lockfile, and installed Chrome. Follow the [build procedure](deployment.md#production-build) and [quality commands](../README.md#checks). Routine checks use synthetic fixtures and public-data stubs. Review the change and the default-branch SHA before manually running **Planner quality checks**. Compare the workflow SHA, Pages deployment URL and served `revision.json` before reporting success. Retain links to the green workflow, deployment and signed-out smoke evidence. [Deployment steps](deployment.md#release-workflow)

| Symptom                          | What to inspect                                                                                                                                                                                  |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Checks fail                      | Open the first failing Actions step. Reproduce with pinned versions and the root lockfile. Fix the issue and rerun on the reviewed revision.                                                     |
| Upload or deploy fails           | Verify Pages uses GitHub Actions, the artifact has `index.html` at its root, and the `github-pages` environment allows the default branch. Check the deployment job and its artifact dependency. |
| Wrong revision or missing assets | Compare `revision.json` with the workflow SHA and use the URL from the deployment output. Check HTTPS, asset status, MIME types, cache headers and a fresh browser before rerunning.             |
| Simulation fails to load         | Switch to **Rule-based planning** and retry after checking that the lazy graph chunk is served. Keep simulation labeled as fixture-backed.                                                       |
| Saved data is unavailable        | Keep the draft open and use **Export JSON**. Check browser storage settings and the site origin. An import creates a pending revision that needs approval before saving.                         |

## Check the published site

This command opens the public site in signed-out Chrome windows. It checks planning, editing, approval, saving, import and export, live weather and exchange rates, the simulated workflow and the mobile layout. It takes under a minute and makes a few public-data requests with a synthetic trip.

```powershell
node tests/browser/release.mjs
```

Pass another address as an argument to check a different deployment. Set `TRAVEL_CAPTURE_SCREENSHOTS` to `1` to replace the images in `docs/images/portfolio/`. CI does not run this check, because it depends on external services.

## Roll back or disable

1. Find the last verified SHA and run in Actions and Pages deployment history. On a branch, revert the faulty changes with `git revert` and review the resulting tree. Merge the reviewed revert to the default branch and manually run the same release workflow. Keep the commit history intact.
2. Compare the served `revision.json` to the rollback workflow SHA and repeat the signed-out smoke. Check saved itinerary and import compatibility. A code rollback cannot undo browser data deletion.
3. For a narrowly scoped incident, ship a reviewed change that hides the affected mode or turns off provider calls at the browser workflow boundary, keeping offline planning available. For a site-wide privacy or integrity incident, an authorized maintainer can unpublish Pages, then re-enable it after remediation and verification. [Unpublishing a Pages site](https://docs.github.com/en/pages/getting-started-with-github-pages/unpublishing-a-github-pages-site)

## Public-data outages

- Leave **Request public weather and FX** off to plan offline. Forecasts beyond supported dates stay labeled outside forecast coverage. If FX is unavailable or stale and conversion is required, use a same-currency estimate if appropriate, or leave the draft pending. Approval requires a complete budget.
- On transient failure, weather may reuse a same-day cached snapshot up to six hours after retrieval. The normal same-day TTL is one hour. FX normally caches directed pairs for 24 hours and can return an eligible stale snapshot up to seven days after retrieval. A reference date more than four UTC calendar days old is marked stale. Requests and in-memory caches are bounded. Reload clears the provider caches. [Provider decisions](decisions.md#phase-2-decisions)
- Confirm the user's opt-in and inspect request status, CORS, provider terms and reference timestamps. Use at most a few synthetic public-data calls for diagnosis. Keep fixtures visibly labeled and show gaps when a source is unavailable. Never collect or share visitor trip details while debugging.

## Maintain catalog and dependencies

Review attraction identity, location and the venue's official price evidence before updating catalog JSON. Record a Wikidata revision and check date. Unknown prices stay unknown. Run catalog and public-data tests, the evaluation gate and Chrome workflows before releasing. For dependencies or provider API changes, review release notes, licenses, advisory results and quota or terms changes. Update the root lockfile with pinned tools, inspect artifact changes, then rerun the release checks. [Catalog curation](../data/provenance.md) · [Security review](security-review.md)

The portfolio has no service availability guarantee or central visitor telemetry. Local run history can be downloaded or cleared in the app. Availability of optional providers and browser storage can vary. [Monitoring](monitoring.md)
