import assert from "node:assert/strict";
import { readFile, mkdir } from "node:fs/promises";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer, preview } from "vite";
import { benchmarkBrowser } from "./performance.mjs";

let browser;
let dev;
let production;
const publicWeather = "https://api.open-meteo.com/**";
const projectPath = "/planner-release-probe/";

before(async () => {
  dev = await createServer({
    server: { host: "127.0.0.1", port: 0 },
    logLevel: "error",
  });
  await dev.listen();
  production = await preview({
    appType: "mpa",
    base: projectPath,
    preview: { host: "127.0.0.1", port: 0 },
    logLevel: "error",
  });
  browser = await chromium.launch({ channel: "chrome" });
  console.log(`Chrome ${browser.version()}`);
});

after(async () => {
  await browser?.close();
  if (production)
    await new Promise((resolve) => production.httpServer.close(resolve));
  await dev?.close();
});

async function withPage(options, callback) {
  const {
    size = { width: 1440, height: 1060 },
    target = "production",
    init,
  } = options;
  const server = target === "development" ? dev : production;
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  const context = await browser.newContext({
    viewport: size,
    deviceScaleFactor: 1,
    isMobile: size.width < 500,
    hasTouch: size.width < 900,
    reducedMotion: "reduce",
  });
  const errors = [];
  const external = [];
  try {
    if (init) await context.addInitScript(init);
    await context.route("**/*", (route) => {
      if (
        route
          .request()
          .url()
          .startsWith(origin + "/")
      )
        return route.continue();
      external.push(new URL(route.request().url()).origin);
      return route.abort();
    });
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    assert.equal(
      (
        await page.goto(origin + (target === "development" ? "/" : projectPath))
      ).status(),
      200,
    );
    await callback(page, context);
    assert.deepEqual(errors, []);
    assert.deepEqual(external, []);
  } finally {
    await context.close();
  }
}

const button = (page, name) => page.getByRole("button", { name, exact: true });
const text = (page, value) => page.getByText(value, { exact: true });
const activityNames = (page) =>
  page
    .locator(".day")
    .first()
    .getByRole("heading", { level: 4 })
    .allTextContents();
const visible = (locator) =>
  locator.waitFor({ state: "visible", timeout: 8_000 });
const itinerary = (page, city) =>
  visible(page.getByRole("heading", { name: `${city} itinerary` }));

async function assertLayout(page) {
  const layout = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    viewport: innerWidth,
    duplicateIds: [...document.querySelectorAll("[id]")]
      .map(({ id }) => id)
      .filter((id, index, ids) => ids.indexOf(id) !== index),
    unlabeled: [...document.querySelectorAll("input:not([hidden]),select")]
      .filter(
        (node) =>
          !node.labels?.length &&
          !node.getAttribute("aria-label") &&
          !node.getAttribute("aria-labelledby"),
      )
      .map((node) => node.outerHTML),
    undersized: [...document.querySelectorAll("button,nav a")]
      .filter((node) => {
        const rect = node.getBoundingClientRect();
        return rect.height > 0 && rect.height < 44;
      })
      .map((node) => node.textContent),
    contrast: [
      [".brand", ".site-header"],
      [".hero p", ":root"],
      [".plan-heading h2", ".plan-heading"],
      [
        ".review-main .primary:not(:disabled)",
        ".review-main .primary:not(:disabled)",
      ],
      [".setup .primary:not(:disabled)", ".setup .primary:not(:disabled)"],
      [".budget-total strong", ".budget-total"],
      [".weather", ".weather"],
    ]
      .filter(([selector]) => document.querySelector(selector))
      .map(([selector, background]) => {
        function luminance(value) {
          const channels = value
            .match(/\d+/g)
            .slice(0, 3)
            .map((channel) => Number(channel) / 255)
            .map((channel) =>
              channel <= 0.04045
                ? channel / 12.92
                : ((channel + 0.055) / 1.055) ** 2.4,
            );
          return (
            0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]
          );
        }
        const colors = [
          luminance(getComputedStyle(document.querySelector(selector)).color),
          luminance(
            getComputedStyle(document.querySelector(background))
              .backgroundColor,
          ),
        ];
        return {
          selector,
          ratio: (Math.max(...colors) + 0.05) / (Math.min(...colors) + 0.05),
        };
      }),
  }));
  assert.ok(layout.width <= layout.viewport, JSON.stringify(layout));
  assert.deepEqual(layout.duplicateIds, []);
  assert.deepEqual(layout.unlabeled, []);
  assert.deepEqual(layout.undersized, []);
  assert.ok(
    layout.contrast.every(({ ratio }) => ratio >= 4.5),
    JSON.stringify(layout.contrast),
  );
}

test("static subpath serves direct links and bundled license notices", async () => {
  await withPage({}, async (page) => {
    const directory = page.url();
    const entry = new URL("index.html#library", directory).href;
    assert.equal((await page.goto(entry)).status(), 200);
    await visible(page.locator("#library"));
    await visible(button(page, "Build itinerary"));
    assert.equal((await page.reload()).status(), 200);
    assert.equal(page.url(), entry);
    await visible(button(page, "Build itinerary"));

    const missing = await page.request.get(
      new URL("unknown-path", directory).href,
    );
    assert.equal(missing.status(), 404);
    const licenses = await page.request.get(
      new URL("third-party-licenses.md", directory).href,
    );
    assert.equal(licenses.status(), 200);
    assert.match(await licenses.text(), /MIT License/i);
    const notices = await page.request.get(
      new URL("third-party-notices.txt", directory).href,
    );
    assert.equal(notices.status(), 200);
    assert.match(
      await notices.text(),
      /@cfworker\/json-schema[\s\S]*js-tiktoken/,
    );
  });
});

test("desktop form validation, full itinerary and print styles", async () => {
  await withPage({}, async (page) => {
    await page.clock.setFixedTime(new Date("2027-01-12T12:00:00Z"));
    await visible(page.getByRole("heading", { name: "Plan your city trip" }));
    await page.keyboard.press("Tab");
    assert.equal(
      await page.evaluate(() => document.activeElement.textContent),
      "Skip to itinerary workspace",
    );
    assert.notEqual(
      await page
        .locator(".skip")
        .evaluate((node) => getComputedStyle(node).outlineStyle),
      "none",
    );
    await page.keyboard.press("Enter");
    assert.equal(
      await page.evaluate(() => document.activeElement.id),
      "workspace",
    );
    const travelers = page.getByLabel("Travelers");
    await travelers.fill("7");
    await button(page, "Build itinerary").click();
    await visible(page.getByRole("alert"));
    assert.equal(await travelers.getAttribute("aria-invalid"), "true");
    await page.waitForFunction(
      () =>
        document.activeElement.getAttribute("aria-describedby") ===
        "error-partySize",
    );
    assert.equal(await page.locator("#timeline").count(), 0);
    await page.getByLabel("Try an example").selectOption("paris");
    assert.equal(await travelers.inputValue(), "2");
    await button(page, "Build itinerary").click();
    await itinerary(page, "Paris");
    await visible(text(page, "€76.00–€128.00"));
    await visible(text(page, "Awaiting approval"));
    await visible(
      page.getByText("Date outside forecast coverage", { exact: true }).first(),
    );
    await assertLayout(page);
    for (const width of [1024, 768]) {
      await page.setViewportSize({ width, height: 900 });
      await assertLayout(page);
    }
    await page.emulateMedia({ media: "print" });
    assert.equal(await button(page, "Approve revision").isVisible(), false);
    assert.equal(
      await page.getByRole("heading", { name: "Paris itinerary" }).isVisible(),
      true,
    );
    assert.equal(
      await page.getByRole("heading", { name: "Trip setup" }).isVisible(),
      false,
    );
  });
});

test("revision editing, approval, IndexedDB reload, export, import, deletion and draft restore", async () => {
  await withPage({}, async (page) => {
    await button(page, "Build itinerary").click();
    await itinerary(page, "Paris");
    assert.equal(await button(page, "Save itinerary").isEnabled(), false);
    await button(page, "Approve revision").click();
    await visible(text(page, "Approved"));
    await button(page, "Save itinerary").click();
    await visible(text(page, "Approved itinerary saved."));
    await page.reload();
    await button(page, "Open").click();
    await visible(text(page, "Approved"));
    const download = page.waitForEvent("download");
    await button(page, "Export JSON").click();
    const exported = await download;
    const bytes = await readFile(await exported.path());
    const original = JSON.parse(bytes);
    assert.equal(original.schemaVersion, 1);
    assert.equal(original.itinerary.approval.status, "approved");
    assert.equal(original.completeness, "complete");
    const input = page.getByLabel("Itinerary JSON file");
    await input.setInputFiles({
      name: "invalid.json",
      mimeType: "application/json",
      buffer: Buffer.from("{"),
    });
    await visible(text(page, "The file does not contain valid JSON."));
    await visible(text(page, "Approved"));
    original.itinerary.draft.explanation =
      "<em>SYNTHETIC_INSTRUCTION_MARKER</em>";
    await input.setInputFiles({
      name: "plan.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(original)),
    });
    await visible(text(page, "Awaiting approval"));
    assert.equal(
      await page
        .getByText("SYNTHETIC_INSTRUCTION_MARKER", { exact: false })
        .count(),
      0,
    );
    assert.equal(await button(page, "Save itinerary").isEnabled(), false);
    assert.equal(await button(page, "Open").count(), 1);
    await button(page, "Approve revision").click();
    await button(page, "Save itinerary").click();
    await page.waitForFunction(
      () => document.querySelectorAll(".saved-list li").length === 2,
    );

    await button(page, "Remove Musée Carnavalet").click();
    await visible(text(page, "Revision 2"));
    await visible(text(page, "Partial draft"));
    await visible(text(page, "Known subtotal · incomplete budget"));
    assert.equal(await button(page, "Approve revision").isEnabled(), false);
    await button(page, "Checkpoint draft").click();
    await visible(text(page, "Draft checkpoint saved in this browser."));
    await page.reload();
    await button(page, "Restore draft").click();
    await visible(
      text(page, "Draft checkpoint restored. No planning run started."),
    );
    assert.equal(await page.locator("#timeline").count(), 0);
    await button(page, "Rebuild day 1").click();
    await visible(text(page, "Revision 3"));
    await visible(text(page, "Awaiting approval"));
    const swap = page.getByLabel("Swap Musée Carnavalet");
    await swap.selectOption({ label: "Musée de Cluny" });
    await visible(text(page, "Revision 4"));
    await visible(
      page.getByRole("heading", { name: "Musée de Cluny", exact: true }),
    );
    await visible(text(page, "Known subtotal · incomplete budget"));
    page.once("dialog", (dialog) => dialog.accept());
    await button(page, "Delete").first().click();
    await visible(text(page, "Saved itinerary deleted."));
    await page.reload();
    await visible(button(page, "Open"));
    assert.equal(await button(page, "Open").count(), 1);
  });
});

test("tablet reordering, revalidation and preservation after regeneration fails", async () => {
  await withPage(
    { target: "development", size: { width: 820, height: 1080 } },
    async (page) => {
      await page.getByLabel("Try an example").selectOption("budapest");
      await button(page, "Build itinerary").click();
      await itinerary(page, "Budapest");
      const first = await activityNames(page);
      assert.equal(first.length, 2);
      await button(page, "Approve revision").click();
      await visible(text(page, "Approved"));
      await button(page, `Move ${first[0]} later`).click();
      await visible(text(page, "Revision 2"));
      assert.deepEqual(await activityNames(page), first.reverse());
      await visible(text(page, "Awaiting approval"));
      await page.getByLabel("Party limit").fill("0");
      await button(page, "Apply changes to current schedule").click();
      await visible(text(page, "Hard constraints failed"));
      await visible(text(page, "Estimated total · over budget"));
      await button(page, "Regenerate trip").click();
      await visible(
        text(
          page,
          "Regeneration could not produce a complete itinerary. Your previous revision is still open.",
        ),
      );
      await visible(text(page, "Revision 3"));
      await visible(
        page.getByRole("heading", { name: "Latest run · partial result" }),
      );
      await assertLayout(page);
    },
  );
});

test("simulated clarification and recovery expose actual recorded local events", async () => {
  await withPage({ size: { width: 390, height: 844 } }, async (page) => {
    await page.getByLabel("Planning mode").selectOption("simulated");
    await page.getByLabel("Simulated scenario").selectOption("clarification");
    await button(page, "Run simulation").click();
    await visible(
      text(
        page,
        "Confirm the requested trip fields before planning. Please review trip dates.",
      ),
    );
    await button(page, "Continue simulation").click();
    await itinerary(page, "Paris");
    await page.getByLabel("Simulated scenario").selectOption("fallback");
    await button(page, "Regenerate trip").click();
    await visible(
      text(page, "Rule-based fallback used. Itinerary ready for review."),
    );
    await page.locator("#timeline summary").click();
    const timeline = page.locator("#timeline");
    await visible(
      timeline.getByText("Simulated repair_v1", { exact: false }).first(),
    );
    await visible(
      timeline.getByText("Rule-based fallback", { exact: true }).first(),
    );
    await visible(
      timeline.getByText("Calculate budget", { exact: true }).first(),
    );
    await assertLayout(page);
    await page.setViewportSize({ width: 320, height: 720 });
    await assertLayout(page);
  });
});

async function useWeatherToday(page) {
  const today = await page.evaluate(() =>
    new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Europe/Paris",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date()),
  );
  await page.getByLabel("Start date").fill(today);
  await page.getByLabel("End date").fill(today);
  await page.getByLabel("Request public weather and FX").check();
  return today;
}

test("cancel during observed weather acquisition and discard the cancelled result", async () => {
  await withPage({}, async (page) => {
    await useWeatherToday(page);
    let release;
    const pending = new Promise((resolve) => {
      release = resolve;
    });
    await page.route(publicWeather, async (route) => {
      await pending;
      await route.abort().catch(() => {});
    });
    try {
      await button(page, "Build itinerary").click();
      await visible(
        page
          .getByRole("status")
          .getByText("Get weather started", { exact: false }),
      );
      await page
        .locator("#setup form")
        .evaluate((form) => form.requestSubmit());
      await button(page, "Cancel run").click();
      await visible(text(page, "Planning cancelled."));
      await page.getByLabel("Try an example").selectOption("athens");
      await page.getByLabel("Request public weather and FX").uncheck();
      await button(page, "Build itinerary").click();
      await itinerary(page, "Athens");
      await text(page, "Recent local runs").click();
      await visible(
        text(page, "1 complete · 0 partial · 0 failed · 1 cancelled"),
      );
    } finally {
      release();
    }
    assert.equal(
      await page.getByRole("heading", { name: "Paris itinerary" }).count(),
      0,
    );
  });
});

test("normalized forecast panel and offline recovery through network failure", async () => {
  await withPage({}, async (page) => {
    const today = await useWeatherToday(page);
    await page.route(publicWeather, (route) =>
      route.fulfill({
        json: {
          latitude: 48.86,
          longitude: 2.35,
          timezone: "Europe/Paris",
          daily_units: {
            time: "iso8601",
            temperature_2m_min: "°C",
            temperature_2m_max: "°C",
            precipitation_probability_max: "%",
          },
          daily: {
            time: [today],
            temperature_2m_min: [10],
            temperature_2m_max: [19],
            precipitation_probability_max: [70],
          },
        },
      }),
    );
    await button(page, "Build itinerary").click();
    await visible(text(page, "Forecast snapshot"));
    await visible(text(page, "10–19 °C · up to 70% precipitation probability"));
    await visible(page.getByRole("link", { name: "Open-Meteo", exact: true }));
  });
  await withPage({}, async (page) => {
    await useWeatherToday(page);
    let weatherCalls = 0;
    await page.route(publicWeather, (route) => {
      weatherCalls++;
      return route.abort("internetdisconnected");
    });
    await button(page, "Build itinerary").click();
    await itinerary(page, "Paris");
    await visible(text(page, "Forecast unavailable"));
    await visible(text(page, "Awaiting approval"));
    assert.ok(weatherCalls >= 1);
  });
});

test("storage unavailable and quota denial retain the draft and allow export", async () => {
  for (const init of [
    () => Object.defineProperty(window, "indexedDB", { value: undefined }),
    () => {
      IDBObjectStore.prototype.add = () => {
        throw new DOMException("Quota exhausted", "QuotaExceededError");
      };
    },
  ]) {
    await withPage({ init }, async (page) => {
      await button(page, "Build itinerary").click();
      await itinerary(page, "Paris");
      await button(page, "Approve revision").click();
      await button(page, "Save itinerary").click();
      await visible(
        page
          .getByRole("alert")
          .getByText("Use Export JSON to keep a copy.", { exact: false }),
      );
      await visible(text(page, "Approved"));
      const download = page.waitForEvent("download");
      await button(page, "Export JSON").click();
      assert.match((await download).suggestedFilename(), /paris-itinerary-r1/);
    });
  }
});

test("a corrupt storage record leaves valid saved revisions available", async () => {
  await withPage({}, async (page) => {
    await button(page, "Build itinerary").click();
    await itinerary(page, "Paris");
    await button(page, "Approve revision").click();
    await button(page, "Save itinerary").click();
    await visible(text(page, "Approved itinerary saved."));
    await page.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const request = indexedDB.open("multi-agent-travel-planner", 1);
          request.onerror = () => reject(request.error);
          request.onsuccess = () => {
            const db = request.result;
            const transaction = db.transaction("workspace", "readwrite");
            transaction
              .objectStore("workspace")
              .add({ key: "saved/corrupt/1", value: { schemaVersion: 99 } });
            transaction.oncomplete = () => {
              db.close();
              resolve();
            };
            transaction.onabort = () => {
              db.close();
              reject(transaction.error);
            };
          };
        }),
    );
    await page.reload();
    await visible(
      text(page, "Some local records could not be read and were skipped."),
    );
    await button(page, "Open").click();
    await visible(text(page, "Approved"));
  });
});

test("a failed simulation bundle leaves rule-based planning available", async () => {
  await withPage({}, async (page) => {
    await page.route(/\/assets\/graph-.*\.js$/, (route) => route.abort());
    await page.getByLabel("Planning mode").selectOption("simulated");
    await button(page, "Run simulation").click();
    await visible(
      text(
        page,
        "The planning run could not finish. Try rule-based planning or run again.",
      ),
    );
    await page.getByLabel("Planning mode").selectOption("guest");
    await button(page, "Build itinerary").click();
    await itinerary(page, "Paris");
  });
});

test("live AI plans through the function and explains when it is off", async () => {
  await withPage({ target: "development" }, async (page) => {
    const url = "https://project.test/agent-step";
    const steps = [];
    let available = true;
    await page.route("**/live-config.ts*", (route) =>
      route.fulfill({
        contentType: "text/javascript",
        body: `export const liveAgentUrl = "${url}";`,
      }),
    );
    await page.route(url, (route) => {
      const headers = {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "content-type",
      };
      if (route.request().method() === "OPTIONS")
        return route.fulfill({ status: 204, headers });
      const step = route.request().postDataJSON();
      steps.push(step);
      if (!available)
        return route.fulfill({
          status: 503,
          headers,
          json: { error: "disabled" },
        });
      const { cityId, dates } = step.trip;
      const slot = (placeId) => [
        { placeId, startTime: "10:30", endTime: "12:00" },
      ];
      const reply =
        step.role === "coordinator"
          ? {
              role: "coordinator",
              decision: {
                kind: "select_tools",
                operations: [
                  {
                    name: "search_places",
                    args: { cityId, categories: [], limit: 30 },
                  },
                ],
              },
            }
          : {
              role: "itinerary",
              operation: step.operation,
              proposal: {
                cityId,
                days: [
                  { date: dates.startDate, slots: slot("Q820892") },
                  { date: dates.endDate, slots: slot("Q640447") },
                ],
                tradeOff: "pace_windows",
                weatherDates: [],
                fxPairs: [],
                uncertainties: ["unverified_hours"],
              },
            };
      return route.fulfill({
        headers,
        json: {
          reply,
          model: "openai/gpt-oss-20b",
          usage: { inputTokens: 10, outputTokens: 5 },
        },
      });
    });
    await page.reload();
    await page.getByLabel("Planning mode").selectOption("live");
    await assertLayout(page);
    await button(page, "Plan with AI").click();
    await itinerary(page, "Paris");
    await visible(text(page, "Itinerary ready for review."));
    assert.equal(await page.getByText("10:30–12:00").count(), 2);
    assert.deepEqual(
      steps.map(({ role }) => role),
      ["coordinator", "itinerary"],
    );
    await page.locator("#timeline summary").click();
    await visible(text(page, "Live AI agents").last());
    await visible(page.getByText("AI itinerary_v4").first());
    assert.equal(await page.getByText("Simulated").count(), 1);
    await button(page, "Approve revision").click();
    await visible(text(page, "Approved"));

    available = false;
    await page.reload();
    await page.getByLabel("Planning mode").selectOption("live");
    await button(page, "Plan with AI").click();
    await visible(
      text(
        page,
        "Live AI is unavailable or its daily limit was reached. Choose Rule-based planning to continue.",
      ),
    );
  });
});

test("exports and clears local monitoring while keeping an approved itinerary", async () => {
  await withPage({ size: { width: 390, height: 884 } }, async (page) => {
    await button(page, "Build itinerary").click();
    await itinerary(page, "Paris");
    await button(page, "Approve revision").click();
    await button(page, "Save itinerary").click();
    await visible(text(page, "Approved itinerary saved."));
    await page.reload();
    await text(page, "Recent local runs").click();
    const download = page.waitForEvent("download");
    await button(page, "Export monitoring JSON").click();
    const exported = JSON.parse(
      await readFile(await (await download).path(), "utf8"),
    );
    assert.deepEqual(exported.summary.outcomes, {
      succeeded: 1,
      partial: 0,
      failed: 0,
      cancelled: 0,
    });
    assert.equal(exported.runs[0].usage, null);
    assert.equal(exported.runs[0].counters.toolExecutions, 4);
    assert.equal(
      exported.runs[0].events.some(({ tool }) => tool === "calculate_budget"),
      true,
    );
    assert.equal(JSON.stringify(exported).includes("Paris"), false);
    assert.equal(JSON.stringify(exported).includes("confirmedTrip"), false);
    if (process.env.TRAVEL_BROWSER_BENCH === "1") {
      const capture = new URL("../../.local/phase-6/", import.meta.url);
      await mkdir(capture, { recursive: true });
      await page.locator(".local-history").screenshot({
        path: fileURLToPath(new URL("monitoring-mobile.png", capture)),
      });
    }
    await button(page, "Clear monitoring history").click();
    await visible(text(page, "Local monitoring history cleared."));
    await page.reload();
    await button(page, "Open").click();
    await visible(text(page, "Approved"));
    assert.equal(await text(page, "Recent local runs").count(), 0);
    await assertLayout(page);
  });
});

test(
  "measure browser startup, execution responsiveness and IndexedDB",
  {
    skip: process.env.TRAVEL_BROWSER_BENCH !== "1",
    timeout: 120_000,
  },
  () => benchmarkBrowser(withPage, browser.version()),
);
