import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { arch, cpus, platform } from "node:os";
import { format } from "prettier";

const sampleCount = 20;
const warmup = 5;

function stats(samples, field) {
  const sorted = samples.map((sample) => sample[field]).sort((a, b) => a - b);
  return {
    n: sorted.length,
    p50: sorted[Math.ceil(sorted.length * 0.5) - 1],
    p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
  };
}

export async function benchmarkBrowser(withPage, chrome) {
  const cold = [];
  for (let sample = 0; sample < sampleCount; sample++) {
    await withPage({}, async (page) => {
      await page.getByRole("button", { name: "Build itinerary" }).waitFor();
      cold.push(
        await page.evaluate(() => ({
          formVisible: performance.now(),
          domContentLoaded:
            performance.getEntriesByType("navigation")[0]
              .domContentLoadedEventEnd,
        })),
      );
    });
  }
  const warm = {};
  await withPage({}, async (page) => {
    for (const mode of ["guest", "simulated"]) {
      await page.getByLabel("Planning mode").selectOption(mode);
      warm[mode] = [];
      for (let sample = 0; sample < sampleCount + warmup; sample++) {
        const result = await page.evaluate(async () => {
          const status = document.querySelector(".run-status");
          const tasks = [];
          const observer = new PerformanceObserver((list) =>
            tasks.push(...list.getEntries()),
          );
          observer.observe({ entryTypes: ["longtask"] });
          let frameId;
          const frames = [];
          const frame = (time) => {
            frames.push(time);
            frameId = requestAnimationFrame(frame);
          };
          await new Promise((resolve) => requestAnimationFrame(resolve));
          frameId = requestAnimationFrame(frame);
          const start = performance.now();
          await new Promise((resolve, reject) => {
            const finish = new MutationObserver(() => {
              if (!status.textContent.includes("Itinerary ready for review."))
                return;
              clearTimeout(timer);
              finish.disconnect();
              resolve();
            });
            const timer = setTimeout(() => {
              finish.disconnect();
              reject(new Error("No complete itinerary in benchmark"));
            }, 8000);
            finish.observe(status, {
              childList: true,
              subtree: true,
              characterData: true,
            });
            document.querySelector("#setup form").requestSubmit();
          });
          const duration = performance.now() - start;
          await new Promise((resolve) => requestAnimationFrame(resolve));
          await new Promise((resolve) => requestAnimationFrame(resolve));
          cancelAnimationFrame(frameId);
          tasks.push(...observer.takeRecords());
          observer.disconnect();
          return {
            duration,
            longestFrameGap: Math.max(
              0,
              ...frames.slice(1).map((time, index) => time - frames[index]),
            ),
            longTasks: tasks.filter(
              (task) =>
                task.startTime >= start && task.startTime <= start + duration,
            ).length,
          };
        });
        if (sample >= warmup) warm[mode].push(result);
      }
    }
  });
  let indexedDB;
  await withPage({ target: "development" }, async (page) => {
    indexedDB = await page.evaluate(
      async ({ sampleCount, warmup }) => {
        const { guestExample } = await import("/app/guest.ts");
        const { planGuest } = await import("/planner/guest.ts");
        const { offlineWeather } = await import("/tools/weather.ts");
        const { approveReview, reviewRun } =
          await import("/planner/revision.ts");
        const { saveApproved, listLocal, deleteLocal, savedKey } =
          await import("/storage/local.ts");
        const guest = await planGuest(guestExample, {
          getWeather: offlineWeather,
        });
        const samples = [];
        for (let sample = 0; sample < sampleCount + warmup; sample++) {
          const review = approveReview(reviewRun(guest.state));
          const start = performance.now();
          await saveApproved(review);
          const saved = performance.now();
          const list = await listLocal();
          const found = performance.now();
          if (list.saved.length !== 1 || !list.saved[0].review.complete)
            throw new Error("IndexedDB benchmark round trip failed");
          await deleteLocal(savedKey(review.revision));
          if (sample >= warmup)
            samples.push({ save: saved - start, read: found - saved });
        }
        return samples;
      },
      { sampleCount, warmup },
    );
  });
  const results = new URL("../../evaluation/results/", import.meta.url);
  const dist = new URL("../../dist/assets/", import.meta.url);
  const files = (await readdir(dist)).sort();
  const assets = [];
  for (const file of files) {
    const bytes = await readFile(new URL(file, dist));
    assets.push({
      file,
      bytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    });
  }
  await mkdir(results, { recursive: true });
  const report = {
    measuredAt: new Date().toISOString(),
    environment: {
      node: process.version,
      chrome,
      platform: platform(),
      architecture: arch(),
      cpu: cpus()[0]?.model,
    },
    warmup,
    assets,
    measurementsMs: {
      coldFormVisible: stats(cold, "formVisible"),
      coldDomContentLoaded: stats(cold, "domContentLoaded"),
      warmGuest: stats(warm.guest, "duration"),
      warmSimulation: stats(warm.simulated, "duration"),
      guestFrameGap: stats(warm.guest, "longestFrameGap"),
      simulatedFrameGap: stats(warm.simulated, "longestFrameGap"),
      indexedDBSave: stats(indexedDB, "save"),
      indexedDBRead: stats(indexedDB, "read"),
    },
    raw: { cold, warm, indexedDB },
  };
  await writeFile(
    new URL("browser-performance.json", results),
    await format(JSON.stringify(report), { parser: "json" }),
  );
}
