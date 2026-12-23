export default {
  build: {
    outDir: "worker-dist",
    lib: {
      entry: "worker/entry.mjs",
      name: "PhaseZeroMockWorker",
      formats: ["iife"],
      fileName: () => "worker.js",
    },
  },
};
