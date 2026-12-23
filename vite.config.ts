import { defineConfig } from "vitest/config";

export default defineConfig({
  root: "src",
  base: "./",
  envDir: false,
  envPrefix: [],
  server: { fs: { allow: ["src", "node_modules"] } },
  build: {
    outDir: "../dist",
    emptyOutDir: true,
    license: { fileName: "third-party-licenses.md" },
  },
  test: {
    include: ["tests/**/*.test.ts", "evaluation/run.test.ts"],
    coverage: {
      include: [
        "src/agents/graph.ts",
        "src/planner/validate.ts",
        "src/tools/budget.ts",
      ],
      reporter: ["text", "json-summary"],
      reportOnFailure: true,
      thresholds: { perFile: true, lines: 80, branches: 80 },
    },
  },
});
