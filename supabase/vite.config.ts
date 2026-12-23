import { defineConfig } from "vite";

/** Bundles the function and the shared checks into the one file Supabase deploys. */
export default defineConfig({
  envDir: false,
  publicDir: false,
  ssr: { noExternal: true, target: "webworker" },
  build: {
    ssr: "supabase/entry.ts",
    outDir: "supabase/functions/agent-step",
    emptyOutDir: true,
    minify: false,
    rollupOptions: { output: { entryFileNames: "index.ts" } },
  },
});
