// The booking page end to end, in a real browser: the Turnstile gate, the
// meeting's open times picked day first in the visitor's time zone, the form and the booking, a time taken meanwhile and
// an API that fails. The built site is served by `astro preview`; the API
// and Turnstile are stubbed in the browser, so nothing is booked and no
// challenge is solved. Run with `npm run test:e2e`, which builds the site
// against the stub API first.
//
// The browser is Chrome: CHROME_PATH if set, else the installed Chrome. It
// runs in Chicago's time zone, so the visitor's own zone is known.

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chromium } from "playwright-core";

const PORT = 4329;
const SITE = `http://localhost:${PORT}`;
const API = "https://api.e2e.test";

const TYPE = {
  id: "general-meeting",
  title: "General meeting",
  person: "Kaiano Levine",
  duration_minutes: 60,
  time_zone: "America/Chicago",
};
const SLOTS = [
  { starts_at: "2027-01-08T15:00:00Z", ends_at: "2027-01-08T16:00:00Z" },
  { starts_at: "2027-01-08T17:00:00Z", ends_at: "2027-01-08T18:00:00Z" },
  { starts_at: "2027-01-12T16:00:00Z", ends_at: "2027-01-12T17:00:00Z" },
];

// Stands in for Turnstile: the page's gate passes at once, and a widget the
// form renders hands over a token.
const FAKE_TURNSTILE = `
  window.turnstile = {
    render(el, opts) { setTimeout(() => opts.callback("e2e-token"), 0); return "w1"; },
    reset() {},
    remove() {},
  };
  const pass = () => {
    for (const el of document.querySelectorAll("[data-callback]")) {
      const fn = window[el.dataset.callback];
      if (typeof fn !== "function") return setTimeout(pass, 50);
      fn("gate-token");
    }
  };
  pass();
`;

let server;
let browser;

async function waitForSite() {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(SITE)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`${SITE} did not come up`);
}

before(async () => {
  server = spawn("npx", ["astro", "preview", "--port", String(PORT)], { stdio: "ignore" });
  await waitForSite();
  browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" },
  );
});

after(async () => {
  await browser?.close();
  server?.kill();
});

/** The booking page with the API answering as `api` says; returns what was booked. */
async function openPage(api) {
  const context = await browser.newContext({ timezoneId: "America/Chicago" });
  const page = await context.newPage();
  const booked = [];
  await page.route("https://challenges.cloudflare.com/**", (route) =>
    route.fulfill({ contentType: "text/javascript", body: FAKE_TURNSTILE }),
  );
  await page.route(`${API}/**`, async (route) => {
    const request = route.request();
    const json = (status, body) =>
      route.fulfill({
        status,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" },
        body: JSON.stringify(body),
      });
    if (request.method() === "OPTIONS") return json(204, {});
    if (request.url().endsWith("/availability")) return json(...api.availability());
    booked.push(JSON.parse(request.postData() ?? "{}"));
    return json(...api.book());
  });
  await page.goto(`${SITE}/booking/`);
  return { page, booked };
}

async function chooseFirstTime(page) {
  await page.getByRole("button", { name: "Book a Meeting" }).click();
  await page.getByRole("button", { name: "9:00 AM" }).click();
  await page.getByPlaceholder("Your name").fill("Ann Example");
  await page.getByPlaceholder("Your email").fill("ann@example.com");
}

test("the times are shown and a time is booked", async () => {
  const { page, booked } = await openPage({
    availability: () => [200, { data: { type: TYPE, slots: SLOTS } }],
    book: () => [200, { data: { booking_id: "bk_1", starts_at: SLOTS[0].starts_at, ends_at: SLOTS[0].ends_at } }],
  });
  await page.getByRole("button", { name: "Book a Meeting" }).click();
  await page.getByText("General meeting").waitFor();
  assert.equal(await page.getByRole("button", { name: "11:00 AM" }).count(), 1);

  await page.getByRole("button", { name: "9:00 AM" }).click();
  await page.getByText("Fri, Jan 8 at 9:00 AM").waitFor();
  await page.getByPlaceholder("Your name").fill(" Ann Example ");
  await page.getByPlaceholder("Your email").fill("ann@example.com");
  await page.getByRole("button", { name: "Book →" }).click();

  await page.getByText("Booked: General meeting, Fri, Jan 8 at 9:00 AM.").waitFor();
  assert.equal(await page.locator("#bookingZone").inputValue(), "America/Chicago");
  assert.deepEqual(booked, [
    { starts_at: SLOTS[0].starts_at, name: "Ann Example", email: "ann@example.com", turnstile_token: "e2e-token" },
  ]);
  assert.equal(await page.getByRole("link", { name: /youcanbook/i }).count(), 0);
  await page.close();
});

test("the first open day is chosen, and another day shows its own times", async () => {
  const { page } = await openPage({
    availability: () => [200, { data: { type: TYPE, slots: SLOTS } }],
    book: () => [500, {}],
  });
  await page.getByRole("button", { name: "Book a Meeting" }).click();
  await page.getByText("January 2027").waitFor();
  assert.equal(await page.getByRole("button", { name: "Fri, Jan 8" }).getAttribute("aria-pressed"), "true");
  assert.equal(await page.getByRole("button", { name: "10:00 AM" }).count(), 0);

  await page.getByRole("button", { name: "Tue, Jan 12" }).click();
  await page.getByRole("button", { name: "10:00 AM" }).waitFor();
  assert.equal(await page.getByRole("button", { name: "9:00 AM" }).count(), 0);
  // Days without open times cannot be chosen.
  assert.equal(await page.getByRole("button", { name: "Sat, Jan 9" }).count(), 0);
  await page.close();
});

test("another time zone shows the times in it and books the same moment", async () => {
  const { page, booked } = await openPage({
    availability: () => [200, { data: { type: TYPE, slots: SLOTS } }],
    book: () => [200, { data: { booking_id: "bk_2", starts_at: SLOTS[0].starts_at, ends_at: SLOTS[0].ends_at } }],
  });
  await page.getByRole("button", { name: "Book a Meeting" }).click();
  await page.locator("#bookingZone").selectOption("America/New_York");
  await page.getByRole("button", { name: "10:00 AM" }).click();
  await page.getByText("Fri, Jan 8 at 10:00 AM (America/New York)").waitFor();
  await page.getByPlaceholder("Your name").fill("Ann Example");
  await page.getByPlaceholder("Your email").fill("ann@example.com");
  await page.getByRole("button", { name: "Book →" }).click();

  await page.getByText("Booked: General meeting, Fri, Jan 8 at 10:00 AM.").waitFor();
  assert.equal(booked[0].starts_at, SLOTS[0].starts_at);
  await page.close();
});

test("a time taken meanwhile says so and shows the times again", async () => {
  let loads = 0;
  const { page } = await openPage({
    availability: () => {
      loads += 1;
      return [200, { data: { type: TYPE, slots: loads === 1 ? SLOTS : SLOTS.slice(1) } }];
    },
    book: () => [409, { error: { code: "slot_taken", message: "That time is not open" } }],
  });
  await chooseFirstTime(page);
  await page.getByRole("button", { name: "Book →" }).click();

  await page.getByText("That time was just taken.").waitFor();
  await page.getByRole("button", { name: "11:00 AM" }).waitFor();
  assert.equal(await page.getByRole("button", { name: "9:00 AM" }).count(), 0);
  await page.close();
});

test("an API that cannot be reached says so", async () => {
  const { page, booked } = await openPage({
    availability: () => [502, { error: { code: "booking_unavailable", message: "x" } }],
    book: () => [500, {}],
  });
  await page.getByRole("button", { name: "Book a Meeting" }).click();
  await page.getByText("Open times could not be loaded just now.").waitFor();
  assert.deepEqual(booked, []);
  await page.close();
});

test("a booking the API refuses says why and keeps the form", async () => {
  const { page } = await openPage({
    availability: () => [200, { data: { type: TYPE, slots: SLOTS } }],
    book: () => [502, { error: { code: "booking_failed", message: "x" } }],
  });
  await chooseFirstTime(page);
  await page.getByRole("button", { name: "Book →" }).click();
  await page.getByText("The booking could not be made just now.").waitFor();
  assert.equal(await page.getByPlaceholder("Your name").inputValue(), "Ann Example");
  await page.close();
});
