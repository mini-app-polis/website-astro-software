// Links to a page's selections in a real browser: the filters, views and
// rules a URL names are what the page opens on, and picking others keeps the
// URL in step. The built pages are served from dist, with the API stubbed in
// the browser. Run with `npm run test:e2e`.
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

const finding = (id, repo, severity, over = {}) => ({
  id,
  repo,
  severity,
  run_id: `run-${repo}`,
  source: "conformance_deterministic",
  dimension: "testing",
  violation_id: id,
  finding: `Finding ${id}`,
  evaluated_at: "2027-01-08T00:00:00Z",
  ...over,
});
const FIRST_PAGE = [
  finding("CD-001", "steady-cog", "ERROR"),
  finding("CD-002", "steady-cog", "WARN", { dimension: "delivery" }),
  // The page is full, so there is another.
  ...Array.from({ length: 198 }, (_, i) => finding(`X-${i}`, "steady-cog", "SUCCESS")),
];
const SECOND_PAGE = [finding("CD-003", "later-cog", "ERROR")];

const repo = (name, build, language) => ({
  org: "mini-app-polis",
  name,
  build,
  language,
  url: `https://github.com/mini-app-polis/${name}`,
  private: false,
});

const RULES = ["CD-001", "CD-002"].map((id) => ({ id, domain: "delivery", title: `Rule ${id}`, checkable: true }));

function answer(url) {
  if (url.pathname === "/v1/evaluations") {
    const data = url.searchParams.get("offset") === "0" ? FIRST_PAGE : SECOND_PAGE;
    return { data, meta: { total: FIRST_PAGE.length + SECOND_PAGE.length } };
  }
  if (url.pathname === "/v1/github/status") {
    return {
      data: {
        repositories: [repo("steady-cog", "success", "Python"), repo("broken-site", "failure", "Astro")],
        totals: { repositories: 2, builds: {} },
        orgs: [],
      },
    };
  }
  if (url.pathname === "/v1/standards/catalog") return { data: { rules: RULES } };
  return { data: [] };
}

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

async function openPage(path) {
  const page = await browser.newPage();
  await page.route(`${API}/**`, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify(answer(new URL(route.request().url()))),
    }),
  );
  await page.goto(`${site}${path}`);
  return page;
}

const query = (page) => new URL(page.url()).search;

test("a findings link opens on its filters, and picking others changes the URL", async () => {
  const page = await openPage("/pipeline?severity=WARN&dimension=delivery&type=deterministic");
  await page.getByText("Finding CD-002").waitFor();
  assert.equal(await page.locator("article").count(), 1);
  for (const name of ["WARN", "Delivery", "Deterministic"]) {
    const button = page.locator("[data-pipeline-browser]").getByRole("button", { name, exact: true });
    assert.equal(await button.getAttribute("aria-pressed"), "true", name);
  }
  await page.locator('[data-severity=""]').click();
  assert.equal(query(page), "?dimension=delivery&type=deterministic");
  await page.locator('[data-severity="ERROR"]').click();
  await page.getByText("No findings match the selected filters.").waitFor();
  assert.equal(query(page), "?dimension=delivery&type=deterministic&severity=ERROR");
  await page.close();
});

test("a findings link to a repo past the first page reads on until it finds it", async () => {
  const page = await openPage("/pipeline?repo=later-cog");
  await page.getByText("Finding CD-003").waitFor();
  assert.equal(await page.locator("article").count(), 1);
  assert.equal(await page.locator('[data-repo="later-cog"]').getAttribute("aria-pressed"), "true");
  await page.close();
});

test("a filter the page does not have is ignored", async () => {
  const page = await openPage("/pipeline?severity=LOUD&type=nope");
  await page.getByText("Finding CD-001").waitFor();
  assert.equal(await page.locator('[data-severity=""]').getAttribute("aria-pressed"), "true");
  await page.close();
});

test("the summary opens on its view and run type", async () => {
  const page = await openPage("/pipeline/summary?by=rule&type=deterministic");
  await page.locator("[data-eval-summary-list]").getByText("CD-003").waitFor();
  assert.equal(await page.locator('[data-source-label="Deterministic"]').getAttribute("aria-pressed"), "true");
  await page.getByRole("button", { name: "By Repo" }).click();
  assert.equal(query(page), "?by=repo&type=deterministic");
  await page.close();
});

test("the repositories open on their filter and search", async () => {
  const page = await openPage("/repos?q=astro");
  await page.getByText("broken-site").first().waitFor();
  assert.equal(await page.locator("[data-repo-list] article").count(), 1);
  assert.equal(await page.locator("[data-repo-search]").inputValue(), "astro");
  await page.locator("[data-repo-search]").fill("");
  assert.equal(query(page), "");
  await page.locator("[data-repo-filter]").nth(1).click();
  const picked = await page.locator("[data-repo-filter]").nth(1).getAttribute("data-repo-filter");
  assert.equal(query(page), `?build=${picked}`);
  await page.reload();
  await page.locator(`[data-repo-filter="${picked}"][aria-pressed="true"]`).waitFor();
  await page.close();
});

test("a link to a rule opens its domain and marks the rule", async () => {
  const page = await openPage("/standards#CD-002");
  await page.getByText("Rule CD-002").waitFor({ state: "visible" });
  assert.equal(await page.locator("#CD-002").evaluate((row) => row.matches(":target")), true);
  await page.getByRole("link", { name: "CD-001" }).click();
  assert.equal(new URL(page.url()).hash, "#CD-001");
  await page.close();
});
