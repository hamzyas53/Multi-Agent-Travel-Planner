import { chromium } from "playwright-core";
import { createServer } from "vite";

const server = await createServer({
  appType: "mpa", logLevel: "error", server: { host: "127.0.0.1", port: 0, hmr: false },
});
let browser;
let page;
let popups = 0;
const headed = process.argv.includes("--headed");
try {
  await server.listen();
  const { port } = server.httpServer.address();
  browser = await chromium.launch({ channel: "chrome", headless: !headed });
  const context = await browser.newContext();
  page = await context.newPage();
  page.on("popup", () => { popups++; });
  await page.goto(`http://127.0.0.1:${port}/inference/guest.html`, { timeout: 15_000 });
  await page.getByRole("button", { name: "Check temporary guest access" }).click({ timeout: 8000 });
  const output = (id) => page.waitForFunction(
    (id) => document.getElementById(id)?.textContent, id, { timeout: 40000 },
  );
  const preflight = JSON.parse(await (await output("preflight")).jsonValue());
  console.log(JSON.stringify({ timestamp: new Date().toISOString(), headed, popups, preflight }, null, 2));
  if (preflight.ready) {
    await page.getByRole("button", { name: "Run one free-route request" }).click();
    const result = JSON.parse(await (await output("result")).jsonValue());
    console.log(JSON.stringify({ popups, result }, null, 2));
    process.exitCode = result.valid && result.costMicrocents === 0 ? 0 : 1;
  } else {
    process.exitCode = 1;
  }
} catch (error) {
  const activePrompts = await Promise.all((page?.context().pages() ?? [])
    .filter((tab) => tab !== page).map(async (tab) => {
      const promptText = await tab.locator("body").innerText({ timeout: 2000 }).catch(() => "");
      const popupUrl = new URL(tab.url());
      return {
        temporaryRequested: popupUrl.searchParams.get("attempt_temp_user_creation") === "true",
        signIn: /sign in|log in/i.test(promptText),
        signUp: /sign up|create (an )?account/i.test(promptText),
        verification: /verif(y|ication)|captcha/i.test(promptText),
        guestOption: /continue as (a )?guest|(?:continue|try) without (an )?account/i.test(promptText),
      };
    }));
  console.error(JSON.stringify({ timestamp: new Date().toISOString(),
    headed, popups, activePrompts,
    code: error?.name === "TimeoutError" ? "browser-flow-timeout" : "browser-flow-failed",
  }));
  process.exitCode = 1;
} finally {
  await browser?.close();
  await server.close();
}
