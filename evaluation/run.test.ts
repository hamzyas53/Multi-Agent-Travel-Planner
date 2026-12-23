import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { arch, cpus, platform, release } from "node:os";
import { format } from "prettier";
import { expect, it, vi } from "vitest";
import { createSimulatedPlanner } from "../src/agents/graph";
import { placeSearch } from "../src/planner/coordinator";
import { budgetInputs } from "../src/planner/evidence";
import { planGuest } from "../src/planner/guest";
import { latencyStats } from "../src/planner/monitoring";
import { validateItinerary } from "../src/planner/validate";
import { calculateBudget } from "../src/tools/budget";
import { searchPlaces } from "../src/tools/catalog";
import { datasets } from "./cases";
import { fixtureTools } from "./fixtures";
import { metrics, modes, score, type CaseResult } from "./score";

function sourceSnapshot() {
  const paths = execFileSync(
    "git",
    [
      "-c",
      "core.excludesFile=",
      "ls-files",
      "-co",
      "--exclude-standard",
      "-z",
      "--",
      "src",
      "data",
      "tests",
      "evaluation",
      "package.json",
      "package-lock.json",
      "vite.config.ts",
      "tsconfig.json",
    ],
    { encoding: "utf8" },
  )
    .split("\0")
    .filter((path) => path && !path.startsWith("evaluation/results/"))
    .sort();
  const hash = createHash("sha256");
  for (const path of new Set(paths)) {
    const bytes = readFileSync(path);
    hash.update(JSON.stringify([path, bytes.length])).update(bytes);
  }
  return {
    revision: execFileSync("git", ["rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim(),
    workingTreeSha256: hash.digest("hex"),
  };
}

async function benchmark() {
  const scenario = datasets[0]!.cases[0]!;
  const { tools } = fixtureTools(scenario);
  const guest = await planGuest(scenario.input, tools);
  if (
    !("state" in guest) ||
    !guest.state.candidate ||
    !guest.state.confirmedTrip
  )
    throw new Error("Benchmark requires a complete guest fixture.");
  const { candidate, confirmedTrip, evidence, budget } = guest.state;
  const calculatorArgs = {
    draft: candidate,
    ...budgetInputs(confirmedTrip, evidence),
  };
  const searchArgs = placeSearch(confirmedTrip).args;
  const planner = createSimulatedPlanner({ tools });
  async function measure(run: () => unknown) {
    for (let i = 0; i < 5; i++) await run();
    const samples = [];
    for (let i = 0; i < 50; i++) {
      const start = performance.now();
      await run();
      samples.push(performance.now() - start);
    }
    return { ...latencyStats(samples), samples };
  }
  return {
    case: scenario.id,
    warmupIterations: 5,
    guest: await measure(() => planGuest(scenario.input, tools)),
    simulated: await measure(() => planner.run(scenario.input)),
    catalog: await measure(() => searchPlaces(searchArgs)),
    budget: await measure(() => calculateBudget(calculatorArgs)),
    validation: await measure(() =>
      validateItinerary(candidate, confirmedTrip, evidence, budget),
    ),
  };
}

function ratio(value: {
  passed: number;
  total: number;
  percent: number | null;
}) {
  return value.total
    ? `${value.passed}/${value.total} (${value.percent!.toFixed(1)}%)`
    : "Unavailable (0 applicable)";
}

function markdown(groups: Record<string, ReturnType<typeof metrics>>) {
  const lines = [
    "# Evaluation v1.0.0",
    "",
    "The same fixed synthetic inputs and public-data fixtures ran through the rule-based planner and the local LangGraph simulation. Simulated replies use the rule-based scheduler. Human usefulness, manual-planning time, and real model quality and usage were not measured.",
    "",
    "| Split and mode | Feasible completion | First-pass agent schema | Accepted validation | Forecast outside horizon | Tool selection | p50 / p95 (ms) |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...Object.entries(groups).map(
      ([label, result]) =>
        `| ${label} | ${ratio(result.feasibleCompletion)} | ${ratio(result.firstPassAgentSchema)} | ${ratio(result.acceptedHardConstraints)} | ${ratio(result.outsideForecastLabeling)} | ${ratio(result.toolSelection)} | ${result.latencyMs.p50?.toFixed(2)} / ${result.latencyMs.p95?.toFixed(2)} |`,
    ),
    "",
    "| Split and mode | Complete | Partial | Rejected | Clarification | Unexpected failure | Invalid output |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...Object.entries(groups).map(
      ([label, result]) =>
        `| ${label} | ${Object.values(result.outcomes).join(" | ")} |`,
    ),
    "",
    "See the [rubric](../rubric.md) for denominators and [JSON results](v1.json) for case outcomes, classifications, other metrics, timings and source metadata.",
  ];
  return lines.join("\n") + "\n";
}

it("evaluates distinct synthetic splits in both offline execution modes", async () => {
  expect(datasets.map(({ split, cases }) => [split, cases.length])).toEqual([
    ["development", 40],
    ["held-out", 20],
  ]);
  const allCases = datasets.flatMap(({ cases }) => cases);
  expect(new Set(allCases.map(({ id }) => id)).size).toBe(60);
  expect(new Set(allCases.map(({ input }) => JSON.stringify(input))).size).toBe(
    60,
  );
  const fetch = vi.fn(() => {
    throw new Error("Evaluation attempted an unmocked request.");
  });
  vi.stubGlobal("fetch", fetch);
  const results: (CaseResult & { split: string })[] = [];
  const groups: Record<string, ReturnType<typeof metrics>> = {};
  try {
    for (const { split, cases } of datasets) {
      for (const mode of modes) {
        const rows = [];
        for (const scenario of cases) {
          try {
            rows.push(await score(scenario, mode));
          } catch (error) {
            throw new Error(
              `${split}/${mode}/${scenario.id} did not return a score.`,
              { cause: error },
            );
          }
        }
        groups[`${split} / ${mode}`] = metrics(rows);
        results.push(...rows.map((row) => ({ ...row, split })));
      }
    }
    if (import.meta.env.MODE === "evaluation") {
      mkdirSync("evaluation/results", { recursive: true });
      const report = {
        datasetVersion: datasets[0]!.version,
        executedAt: new Date().toISOString(),
        ...sourceSnapshot(),
        environment: {
          node: process.version,
          npm:
            process.env.npm_config_user_agent?.match(/^npm\/([^ ]+)/)?.[1] ??
            null,
          platform: platform(),
          release: release(),
          arch: arch(),
          cpu: cpus()[0]?.model,
          logicalCpus: cpus().length,
        },
        inference: {
          mode: "offline fixtures",
          usage: null,
          usefulness: null,
          manualPlanningTime: null,
        },
        metrics: groups,
        cases: results,
        warmBenchmarksMs: await benchmark(),
      };
      writeFileSync(
        "evaluation/results/v1.json",
        await format(JSON.stringify(report), { parser: "json" }),
      );
      writeFileSync(
        "evaluation/results/summary.md",
        await format(markdown(groups), { parser: "markdown" }),
      );
    }
  } finally {
    vi.unstubAllGlobals();
  }
  expect(fetch).not.toHaveBeenCalled();
  const deviations = results.filter(
    (row) =>
      row.classification !== row.expected ||
      !row.confirmedInput ||
      !row.envelopeValid ||
      !row.toolSelection ||
      !row.forecastLabelCorrect ||
      row.rainApplied === false ||
      row.budgetAccurate === false ||
      row.clarificationMatch === false ||
      row.recoveryCorrect === false ||
      row.unsupportedFacts !== 0 ||
      row.agentInvocations > 3 ||
      row.repairCount > 1,
  );
  expect(deviations).toEqual([]);
}, 60_000);
