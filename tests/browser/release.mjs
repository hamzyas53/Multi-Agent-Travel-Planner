// Signed-out check of a published site, with real public weather and FX requests.
// node tests/browser/release.mjs [url]   Set TRAVEL_CAPTURE_SCREENSHOTS=1 to refresh docs/images/portfolio.
// Set TRAVEL_CHECK_LIVE_AI=1 to also make one real AI plan, which uses two or three of the shared daily calls.
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const site =
  process.argv[2] ?? "https://hamzyas53.github.io/Multi-Agent-Travel-Planner/";
const capture = process.env.TRAVEL_CAPTURE_SCREENSHOTS === "1";
const directory = fileURLToPath(
  new URL("../../docs/images/portfolio/", import.meta.url),
);
if (capture) await mkdir(directory, { recursive: true });

const publicData = [
  "https://api.open-meteo.com",
  "https://api.frankfurter.dev",
];
const button = (page, name) => page.getByRole("button", { name, exact: true });
const text = (page, value) => page.getByText(value, { exact: true }).first();
const visible = (locator) =>
  locator.waitFor({ state: "visible", timeout: 20_000 });
const shot = (target, name, options) =>
  capture &&
  target.screenshot({
    path: `${directory}${name}.png`,
    animations: "disabled",
    ...options,
  });

const browser = await chromium.launch({ channel: "chrome" });

async function check(name, size, run, expectedOrigins = []) {
  const context = await browser.newContext({
    viewport: size,
    deviceScaleFactor: 1.5,
    isMobile: size.width < 500,
    hasTouch: size.width < 500,
    reducedMotion: "reduce",
  });
  const problems = [];
  const origins = new Set();
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("response", (response) => {
    if (response.status() >= 400)
      problems.push(`${response.status()} ${response.url()}`);
  });
  page.on("request", (request) => {
    const { origin, protocol } = new URL(request.url());
    if (protocol.startsWith("http") && origin !== new URL(site).origin)
      origins.add(origin);
  });
  try {
    assert.equal((await page.goto(site)).status(), 200);
    const detail = await run(page);
    assert.deepEqual(problems, []);
    assert.deepEqual([...origins].sort(), [...expectedOrigins].sort());
    return `PASS ${name}${detail ? ` | ${detail}` : ""}`;
  } catch (error) {
    process.exitCode = 1;
    return `FAIL ${name} | ${error.message} | ${problems.join("; ")}`;
  } finally {
    await context.close();
  }
}

async function reviewAndPersist(page) {
  assert.equal(
    await page.getByLabel("Destination").locator("option").count(),
    6,
  );
  await shot(page, "trip-setup");
  await button(page, "Build itinerary").click();
  await visible(text(page, "€76.00–€128.00"));
  await page.setViewportSize({ width: 1440, height: 1240 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot(page, "itinerary");
  await shot(page.locator(".plan-evidence"), "budget-and-validation");

  await button(page, "Remove Musée Carnavalet").click();
  await visible(text(page, "Partial draft"));
  assert.equal(await button(page, "Approve revision").isEnabled(), false);
  await page
    .locator(".plan-heading")
    .evaluate((node) => node.scrollIntoView({ block: "start" }));
  await shot(page, "human-edit");

  await button(page, "Rebuild day 1").click();
  await visible(text(page, "Awaiting approval"));
  assert.equal(await button(page, "Save itinerary").isEnabled(), false);
  await button(page, "Approve revision").click();
  await button(page, "Save itinerary").click();
  await visible(text(page, "Approved itinerary saved."));
  await page.reload();
  await button(page, "Open").click();
  await visible(text(page, "Approved"));

  const download = page.waitForEvent("download");
  await button(page, "Export JSON").click();
  const buffer = await readFile(await (await download).path());
  assert.equal(JSON.parse(buffer).itinerary.approval.status, "approved");
  await page.getByLabel("Itinerary JSON file").setInputFiles({
    name: "plan.json",
    mimeType: "application/json",
    buffer,
  });
  await visible(text(page, "Awaiting approval"));

  await page.getByLabel("Try an example").selectOption("budapest");
  await button(page, "Regenerate trip").click();
  await visible(page.getByRole("heading", { name: "Budapest itinerary" }));
  await button(page, "Approve revision").click();
  await button(page, "Save itinerary").click();
  await visible(text(page, "Approved itinerary saved."));
  assert.equal(await button(page, "Open").count(), 2);
  await text(page, "Recent local runs").click();
  await shot(page.locator("#library"), "saved-itineraries");
  return "edit, revalidate, approve, save, reload, export and import";
}

async function publicEvidence(page) {
  const today = await page.evaluate(() =>
    new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris" }).format(
      new Date(),
    ),
  );
  const end = new Date(`${today}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + 1);
  await page.getByLabel("Start date").fill(today);
  await page.getByLabel("End date").fill(end.toISOString().slice(0, 10));
  await page.getByLabel("Base currency").selectOption("USD");
  await page.getByLabel("Party limit").fill("220");
  await page.getByLabel("Request public weather and FX").check();
  await button(page, "Build itinerary").click();
  await visible(text(page, "Forecast snapshot"));
  await visible(text(page, "Awaiting approval"));
  await text(page, "Currency conversion").click();
  await page.setViewportSize({ width: 1440, height: 1240 });
  await shot(page.locator(".plan-content"), "weather-and-fx");
  const rate = await page.locator(".budget-panel details li").innerText();
  return `${await page.locator(".weather").first().innerText()} | ${rate}`
    .replaceAll("\n", " ")
    .trim();
}

async function simulation(page) {
  await page.getByLabel("Planning mode").selectOption("simulated");
  await button(page, "Run simulation").click();
  await visible(text(page, "Itinerary ready for review."));
  await page.getByLabel("Simulated scenario").selectOption("fallback");
  await button(page, "Regenerate trip").click();
  await visible(
    text(page, "Rule-based fallback used. Itinerary ready for review."),
  );
  await page.locator("#timeline summary").click();
  await visible(
    page
      .locator("#timeline")
      .getByText("Simulated repair_v1", { exact: false })
      .first(),
  );
  await shot(page.locator("#timeline"), "execution-timeline");
  return "standard run, one repair and deterministic fallback";
}

async function liveAi(page) {
  const day = (offset) =>
    new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  await page.getByLabel("Start date").fill(day(3));
  await page.getByLabel("End date").fill(day(4));
  await page.getByLabel("Planning mode").selectOption("live");
  await page.getByLabel("Request public weather and FX").check();
  await button(page, "Plan with AI").click();
  await visible(text(page, "Itinerary ready for review."));
  await page.locator("#timeline summary").click();
  await shot(page.locator("#timeline"), "live-ai-timeline");
  return "two model roles produced an accepted plan without fallback";
}

async function mobile(page) {
  await button(page, "Build itinerary").click();
  await visible(text(page, "€76.00–€128.00"));
  const { scrollWidth, innerWidth: width } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth,
  }));
  assert.ok(scrollWidth <= width, `${scrollWidth} exceeds ${width}`);
  await page
    .locator("#workspace")
    .evaluate((node) => node.scrollIntoView({ block: "start" }));
  await shot(page, "mobile");
  return `no horizontal overflow at ${width} px`;
}

try {
  const marker = await fetch(new URL("revision.json", site));
  console.log(
    `${site}\nChrome ${browser.version()} | ${new Date().toISOString()} | revision ${marker.ok ? (await marker.json()).revision : "unmarked"}`,
  );
  const desktop = { width: 1440, height: 1000 };
  const results = await Promise.all([
    check("review and persistence", desktop, reviewAndPersist),
    check("public weather and FX", desktop, publicEvidence, publicData),
    check("simulated orchestration", desktop, simulation),
    check("mobile layout", { width: 390, height: 844 }, mobile),
    ...(process.env.TRAVEL_CHECK_LIVE_AI === "1"
      ? [
          check("live AI", desktop, liveAi, [
            "https://api.open-meteo.com",
            "https://jppofqjbjbgpwxvvarpn.supabase.co",
          ]),
        ]
      : []),
  ]);
  console.log(results.join("\n"));
} finally {
  await browser.close();
}
