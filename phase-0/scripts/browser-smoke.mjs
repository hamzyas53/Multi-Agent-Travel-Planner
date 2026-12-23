import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { preview } from "vite";
import { publicData } from "./public-data.mjs";
import { checkMockHttp } from "./mock-http.mjs";

const placesOnly = process.argv.includes("--places");
const dataOnly = process.argv.includes("--data") || placesOnly;
const server = await preview({
  base: "/phase-0-probe/",
  preview: { host: "127.0.0.1", port: 0 },
  logLevel: "error",
});
let browser;
try {
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" || message.text().includes("externalized for browser compatibility")) {
      errors.push(message.text());
    }
  });
  const { port } = server.httpServer.address();
  const origin = `http://127.0.0.1:${port}`;
  const url = `${origin}/phase-0-probe/`;
  const requested = [];
  page.on("request", (request) => requested.push(request.url()));
  if (!dataOnly) {
    await page.route("**/*", (route) =>
      route.request().url().startsWith(origin + "/") ? route.continue() : route.abort());
  }
  assert.equal((await page.goto(url)).status(), 200);
  console.log(`Chrome ${browser.version()}, new browser context, ${url}`);

  if (dataOnly) {
    page.on("requestfailed", (request) => {
      console.log(request.failure()?.errorText, request.url());
    });
    const evidence = await page.evaluate(publicData, placesOnly);
    console.log(JSON.stringify(evidence, null, 2));
    if (!placesOnly) {
      assert.ok(evidence.weather.ok);
      assert.equal(evidence.fx.filter(({ ok }) => ok).length, 7);
    }
    assert.ok(evidence.places.ok);
  } else {
    const cases = {
      valid: ["itinerary"],
      repair: ["itinerary", "repair", "itinerary"],
      fallback: ["itinerary", "repair", "itinerary", "guest"],
    };
    const output = page.locator("#result");
    for (const [scenario, tail] of Object.entries(cases)) {
      await page.getByRole("button", { name: `Save ${scenario} checkpoint` }).click();
      await page.waitForFunction(() => document.querySelector("#result")?.textContent, null, { timeout: 5000 });
      const partial = JSON.parse(await output.textContent());
      assert.deepEqual(partial.trace, ["coordinator", "tool"]);
      assert.equal(partial.selected, null);

      await page.reload();
      assert.equal(await output.textContent(), "");
      await page.getByRole("button", { name: "Restore and finish" }).click();
      await page.waitForFunction(() => document.querySelector("#result")?.textContent, null, { timeout: 5000 });
      const result = JSON.parse(await output.textContent());
      assert.equal(result.scenario, scenario);
      assert.deepEqual(result.trace, ["coordinator", "tool", ...tail]);
      assert.equal(result.repairs, scenario === "valid" ? 0 : 1);
      assert.equal(result.selected, partial.candidates[0]);
      console.log(`${scenario} passed after reload: ${result.trace.join(" -> ")}`);
    }
    assert.deepEqual(errors, []);
    assert.ok(requested.some((url) => url.includes("/phase-0-probe/assets/")));
    assert.ok(requested.every((url) => url.startsWith(origin + "/")));
    console.log("PASS: production assets under a project path, no browser errors or external requests");
    await page.unroute("**/*");
    await checkMockHttp(page, origin);
  }
} finally {
  await browser?.close();
  await new Promise((resolve) => server.httpServer.close(resolve));
}
