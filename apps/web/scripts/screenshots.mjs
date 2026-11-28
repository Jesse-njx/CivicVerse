// Headless screenshots of every main route at 1440x900, 1920x1080 and 390x844.
// Usage: servers running (./scripts/dev.sh), then `pnpm screenshots`. Output: docs/screenshots/.
import { existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const BASE = process.env.CIVICVERSE_WEB ?? "http://127.0.0.1:5175";
const OUT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../docs/screenshots");
mkdirSync(OUT, { recursive: true });

const SYSTEM_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const browser = await chromium.launch({
  headless: true,
  ...(process.env.PW_CHROME ? { executablePath: process.env.PW_CHROME } : existsSync(SYSTEM_CHROME) ? { channel: "chrome" } : {}),
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});

const SIZES = [
  { name: "1440", width: 1440, height: 900 },
  { name: "1920", width: 1920, height: 1080 },
  { name: "390", width: 390, height: 844, mobile: true },
];

async function login(page, persona) {
  await page.goto(`${BASE}/`);
  await page.evaluate(async (p) => {
    await fetch("/api/v1/auth/demo-login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ persona: p }) });
  }, persona);
}

async function post(page, path, body) {
  return page.evaluate(async ([path, body]) => {
    const csrf = document.cookie.match(/(?:^|;\s*)cv_csrf=([^;]+)/)?.[1] ?? "";
    const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": decodeURIComponent(csrf) }, body: body ? JSON.stringify(body) : undefined });
    return r.json();
  }, [path, body]);
}

async function settle(page, ms = 2500) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(ms);
}

// Deterministic state: reset the demo workspace first (staff-only endpoint).
{
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await login(page, "staff");
  await page.goto(`${BASE}/`);
  console.log("reset", JSON.stringify(await post(page, "/api/v1/demo/reset")));
  await ctx.close();
}

for (const size of SIZES) {
  const mk = async (persona) => {
    const ctx = await browser.newContext({
      viewport: { width: size.width, height: size.height },
      deviceScaleFactor: 1,
      isMobile: !!size.mobile,
      hasTouch: !!size.mobile,
      reducedMotion: "reduce",
    });
    const page = await ctx.newPage();
    if (persona) await login(page, persona);
    return { ctx, page };
  };
  const shot = async (page, name, opts = {}) => {
    const file = `${OUT}/${name}-${size.name}.png`;
    await page.screenshot({ path: file, fullPage: !!opts.fullPage });
    console.log("saved", file);
  };

  // Visitor routes
  {
    const { ctx, page } = await mk(null);
    await page.goto(`${BASE}/`); await settle(page, 4000); await shot(page, "home");
    if (size.name === "1440") await shot(page, "home-full", { fullPage: true });
    await page.goto(`${BASE}/explore`); await settle(page, 3500); await shot(page, "explore");
    await page.getByRole("button", { name: /St\. Jacobs Schoolhouse Theatre/ }).first().click();
    await settle(page, 2500); await shot(page, "explore-place");
    await page.goto(`${BASE}/services`); await settle(page); await shot(page, "services");
    await page.locator('a[href^="/services/"]').first().click(); await settle(page); await shot(page, "service-detail");
    await page.goto(`${BASE}/events`); await settle(page, 3000); await shot(page, "events");
    await page.goto(`${BASE}/businesses`); await settle(page); await shot(page, "businesses");
    await page.goto(`${BASE}/assistant`); await settle(page);
    const box = page.getByRole("textbox").first();
    await box.fill("What can I do this weekend?");
    await box.press("Enter");
    await page.waitForTimeout(3500);
    await shot(page, "assistant");
    await page.goto(`${BASE}/report`); await settle(page); await shot(page, "report-signin");
    await ctx.close();
  }

  // Resident routes
  {
    const { ctx, page } = await mk("resident_a");
    await page.goto(`${BASE}/report`); await settle(page);
    await page.getByTestId("use-sample-photo").click();
    await page.getByText(/Re-encoded by the server/).waitFor();
    await shot(page, "report-step1");
    await page.getByRole("button", { name: "Next: location" }).click(); await settle(page, 3000);
    await page.getByRole("button", { name: /Pin at map centre/ }).click(); await page.waitForTimeout(800);
    await shot(page, "report-step2");
    await page.getByTestId("to-details").click();
    await page.getByLabel("What is the problem?").fill("The street light outside the theatre on King Street has been out for three nights.");
    await page.getByRole("button", { name: /Suggest a category/ }).click();
    await page.getByTestId("suggestion").waitFor();
    await shot(page, "report-step3");
    if (size.name === "1440") {
      // Submit once so the request pages and the staff console show a real, just-created ticket.
      await page.getByRole("checkbox", { name: /checked that my description/ }).check();
      await page.getByRole("checkbox", { name: /Demo portal - not sent/ }).check();
      await page.getByTestId("submit-issue").click();
      await page.getByTestId("issue-ref").waitFor();
      await shot(page, "report-done");
    }
    await page.goto(`${BASE}/requests`); await settle(page); await shot(page, "requests");
    const reqLink = page.locator('a[href^="/requests/"]').first();
    if (await reqLink.count()) { await reqLink.click(); await settle(page); await shot(page, "request-detail"); }
    await ctx.close();
  }

  // Staff console
  {
    const { ctx, page } = await mk("staff");
    await page.goto(`${BASE}/admin`); await settle(page, 3500); await shot(page, "admin");
    await page.getByTestId("admin-queue").getByRole("button").first().click(); await settle(page, 1500);
    await shot(page, "admin-ticket");
    await page.goto(`${BASE}/admin?tab=audit`); await settle(page); await shot(page, "admin-audit");
    await ctx.close();
  }
}

await browser.close();
