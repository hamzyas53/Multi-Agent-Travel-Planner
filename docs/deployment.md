# GitHub Pages deployment

The release serves a React and Vite build from GitHub Pages. The browser runs local planning and the fixture-backed LangGraph simulation. IndexedDB holds visitor itineraries and monitoring on the same origin. Optional lookups go directly to Open-Meteo and Frankfurter from the browser. The Pages artifact contains static files and requires no application server or visitor account. [Architecture](architecture.md) · [Catalog provenance](../data/provenance.md)

## Verified release

GitHub Pages published `4835bf255eec4fa2daec7774ed96c191bc130e85` on 23 December 2026 at 12:54:49 UTC. Both workflow jobs passed, and the public `revision.json` matches the workflow SHA. The deployment job supplied the public URL. All eight served build files matched the audited local build byte-for-byte. [Public demo](https://hamzyas53.github.io/Multi-Agent-Travel-Planner/) · [Served revision](https://hamzyas53.github.io/Multi-Agent-Travel-Planner/revision.json) · [Workflow run](https://github.com/hamzyas53/Multi-Agent-Travel-Planner/actions/runs/51337141698) · [Deployment job](https://github.com/hamzyas53/Multi-Agent-Travel-Planner/actions/runs/51337141698/job/158599257648)

A signed-out check of the same revision passed again on 23 December 2026 at 20:28 UTC. It covered planning, editing, approval, storage, live weather and exchange rates, the simulated workflow and the mobile layout. The Phase 8 source still builds the same eight files, so it needed no new release. [Repeat the check](runbook.md#check-the-published-site)

The live AI function is deployed separately. [Live AI setup](live-ai-setup.md)

## Production build

With Node **26.13.1** and npm **11.20.0**, run these commands at the repository root.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build
npm run preview
```

Vite's relative base (`./`) lets the same `dist/` serve at a project subpath or a site root. There is one HTML entry with in-page fragment links for setup, the itinerary and the library. A refresh or direct link to the project directory or `index.html` with a fragment works without a host rewrite. The local browser release check verifies a 404 on an unsupported path. Vite disables environment-file discovery and client environment prefixes. The build needs no `.env` file.

The output carries bundled dependency licenses in `third-party-licenses.md` and matching upstream notices for two packages whose npm archives omit the text in `third-party-notices.txt`. Weather results credit Open-Meteo, link CC BY 4.0 and identify app normalization. FX results identify Frankfurter's reference data and date. The catalog records Wikidata revisions and scoped venue sources. [Vite build options](https://vite.dev/config/build-options.html#build-license) · [Supplemental notices](../src/public/third-party-notices.txt) · [Wikidata licensing](https://www.wikidata.org/wiki/Wikidata:Licensing) · [Open-Meteo terms](https://open-meteo.com/en/terms) · [Frankfurter usage](https://frankfurter.dev/)

## Release workflow

1. Confirm the [intended repository](https://github.com/hamzyas53/Multi-Agent-Travel-Planner), public visibility, and the approved default-branch revision. Verify Git commit metadata and scan source, history and artifact before the first push. Keep private local history and generated Graphify outputs outside the public release.
2. An authorized maintainer selects **GitHub Actions** in **Settings → Pages → Build and deployment → Source** and restricts the `github-pages` deployment environment to the default branch.
3. In **Actions → Planner quality checks**, choose **Run workflow** on the default branch. Ordinary pushes and pull requests run checks without publishing.
4. The existing CI job installs from the lockfile, checks formatting, lint and types, runs tests with coverage and the offline evaluation gate, builds with Vite, and runs Chrome workflows. A successful release run writes `dist/revision.json` with the Git commit SHA and uploads only `dist/` as the Pages artifact.
5. The deployment job requires the successful check job. It uses the `github-pages` environment and grants the Pages and OIDC write permissions only to the deploy job. Manual release runs share one concurrency group and an active release can finish before the next starts.
6. Open the final URL from the deploy job in a fresh signed-out browser. Compare `<site-base>/revision.json` with the workflow SHA and record the workflow link and verification in the [handoff](phase-7-handoff.md).

[Workflow](../.github/workflows/ci.yml) · [Configure a publishing source](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site) · [Custom Pages workflows](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)

## Cost and evidence

The intended host uses GitHub Free with a public repository, the provided `github.io` address and a standard Ubuntu runner. Use no paid runners, custom domain, paid services or trial credits. The public weather endpoint is for non-commercial use. Keep the demo within the published terms and limits. The [Phase 7 handoff](phase-7-handoff.md) records observed deployment and browser evidence. [Pages limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits) · [Actions billing](https://docs.github.com/en/actions/concepts/billing-and-usage)
