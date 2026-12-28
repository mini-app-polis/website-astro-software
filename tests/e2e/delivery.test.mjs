// The delivery page in a real browser: the built page is served from dist, with
// the API stubbed in the browser. Run with `npm run test:e2e`. It does not use
// `astro preview`, which the booking tests run at the same time: a second one
// may refuse to start.
//
// The browser is Chrome: CHROME_PATH if set, else the installed Chrome.

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname } from "node:path";
import { chromium } from "playwright-core";

const DIST = new URL("../../dist/", import.meta.url);
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const API = "https://api.e2e.test";

const REPO = {
  org: "mini-app-polis",
  name: "steady-cog",
  runs: 4,
  deployments: 4,
  verified_releases: 4,
  deployments_per_week: 0.93,
  lead_time_secs: 1200,
  change_failure_rate: 0,
  time_to_restore_secs: null,
  restores: 0,
  failing_streak: 0,
  failing_since: null,
  last_run_at: null,
  last_run_url: null,
  stages: [],
};
const RECOVERED = {
  ...REPO,
  name: "recovered-cog",
  verified_releases: 3,
  change_failure_rate: 0.25,
  time_to_restore_secs: 1980,
  restores: 1,
};

let server;
let site;
let browser;

before(async () => {
  server = createServer(async (req, res) => {
    const { pathname } = new URL(req.url, "http://localhost");
    // As Cloudflare Pages serves it: /repos is repos.html.
    const path = pathname === "/" ? "/index.html" : extname(pathname) ? pathname : `${pathname}.html`;
    try {
      const body = await readFile(new URL(`.${path}`, DIST));
      res.writeHead(200, { "content-type": TYPES[extname(path)] ?? "application/octet-stream" });
      res.end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  site = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" },
  );
});

after(async () => {
  await browser?.close();
  server?.close();
});

async function openPage(status, body) {
  const page = await browser.newPage();
  await page.route(`${API}/**`, (route) =>
    route.fulfill({
      status,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify(body),
    }),
  );
  await page.goto(`${site}/pipeline/delivery`);
  return page;
}

test("each repository shows its figures, under what they mean", async () => {
  const page = await openPage(200, {
    data: { window_days: 30, generated_at: "2027-01-08T00:00:00Z", repositories: [REPO, RECOVERED] },
  });

  const recovered = page.locator("article", { hasText: "recovered-cog" });
  await recovered.getByText("median of 1 recovery").waitFor();
  assert.equal(await recovered.getByText("33m", { exact: true }).count(), 1);
  assert.equal(await recovered.getByText("25%").count(), 1);
  const steady = page.locator("article", { hasText: "steady-cog" });
  assert.equal(await steady.getByText("no failed deployments").count(), 1);
  assert.equal(await page.locator("[data-delivery-context] dt").count(), 4);
  await page.close();
});

test("an API that fails says so and keeps the explanations", async () => {
  const page = await openPage(500, {});
  await page.getByText("Delivery figures could not be read right now.").waitFor();
  assert.equal(await page.locator("article").count(), 0);
  assert.equal(await page.locator("[data-delivery-context]").isVisible(), true);
  await page.close();
});
