// The booking page end to end, in a real browser: the Turnstile gate, the
// meeting's open times picked day first in the visitor's time zone, the form
// and the booking, a time taken meanwhile and an API that fails. The built
// site is served by `astro preview`; the API and Turnstile are stubbed in the
// browser, so nothing is booked and no challenge is solved. Run with
// `npm run test:e2e`, which builds the site against the stub API first.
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
// form renders hands over a token. Like the real one, it looks the gate's
// callback up once, as soon as the page is parsed.
const FAKE_TURNSTILE = `
  window.turnstile = {
    render(el, opts) { setTimeout(() => opts.callback("e2e-token"), 0); return "w1"; },
    reset() {},
    remove() {},
  };
  const pass = () => {
    for (const el of document.querySelectorAll("[data-callback]")) {
      window[el.dataset.callback]?.("gate-token");
    }
  };
  if (document.readyState === "loading") {
    document.addEventListener("readystatechange", pass, { once: true });
  } else pass();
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
async function openPage(api, { path = "/booking/", now, slowScripts = false } = {}) {
  const context = await browser.newContext({
    timezoneId: "America/Chicago",
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const page = await context.newPage();
  if (now) await page.clock.setFixedTime(now);
  const booked = [];
  await page.route("https://challenges.cloudflare.com/**", (route) =>
    route.fulfill({ contentType: "text/javascript", body: FAKE_TURNSTILE }),
  );
  if (slowScripts) {
    await page.route("**/_astro/*.js", async (route) => {
      await new Promise((r) => setTimeout(r, 500));
      await route.continue();
    });
  }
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
  await page.goto(`${SITE}${path}`);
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

test("the gate opens even when Turnstile is ready before the page's own script", async () => {
  for (const [path, button] of [
    ["/booking/", "#openBooking"],
    ["/resume/", "#resumeContent"],
  ]) {
    const { page } = await openPage(
      { availability: () => [500, {}], book: () => [500, {}] },
      { path, slowScripts: true },
    );
    await page.locator(button).waitFor({ timeout: 5_000 });
    await page.close();
  }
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
  await page.getByText("Fri, Jan 8 at 10:00 AM (Eastern Time)").waitFor();
  await page.getByPlaceholder("Your name").fill("Ann Example");
  await page.getByPlaceholder("Your email").fill("ann@example.com");
  await page.getByRole("button", { name: "Book →" }).click();

  await page.getByText("Booked: General meeting, Fri, Jan 8 at 10:00 AM.").waitFor();
  assert.equal(booked[0].starts_at, SLOTS[0].starts_at);
  await page.close();
});

// A meeting whose YouCanBookMe page offers lengths, as the API answers it.
const LENGTHS_TYPE = {
  ...TYPE,
  duration_minutes: 29,
  lengths: [29, 14, 44, 59].map((minutes) => ({ minutes, prices: [] })),
};
const LENGTHS_SLOTS = [
  { starts_at: "2027-01-08T15:00:00Z", ends_at: "2027-01-08T15:29:00Z", lengths: [29, 14, 44] },
  { starts_at: "2027-01-08T15:30:00Z", ends_at: "2027-01-08T15:44:00Z", lengths: [14] },
];

test("a meeting with lengths offers those open at the time and books the one chosen", async () => {
  const { page, booked } = await openPage({
    availability: () => [200, { data: { type: LENGTHS_TYPE, slots: LENGTHS_SLOTS } }],
    book: () => [200, { data: { booking_id: "bk_3", starts_at: LENGTHS_SLOTS[0].starts_at, ends_at: "x" } }],
  });
  await page.getByRole("button", { name: "Book a Meeting" }).click();
  await page.getByText("14, 29, 44 or 59 minutes with Kaiano Levine").waitFor();

  await page.getByRole("button", { name: "9:00 AM" }).click();
  const lengths = page.getByRole("radio");
  assert.deepEqual(await lengths.evaluateAll((els) => els.map((e) => e.value)), ["14", "29", "44"]);
  assert.equal(await page.getByLabel("29 minutes").isChecked(), true);
  await page.getByLabel("44 minutes").check();
  await page.getByPlaceholder("Your name").fill("Ann Example");
  await page.getByPlaceholder("Your email").fill("ann@example.com");
  await page.getByRole("button", { name: "Book →" }).click();

  await page.getByText("Booked: General meeting, Fri, Jan 8 at 9:00 AM, 44 minutes.").waitFor();
  assert.equal(booked[0].minutes, 44);
  await page.close();
});

test("a time open at one length offers only that one, and a meeting with one length offers none", async () => {
  const { page, booked } = await openPage({
    availability: () => [200, { data: { type: LENGTHS_TYPE, slots: LENGTHS_SLOTS } }],
    book: () => [200, { data: { booking_id: "bk_4", starts_at: LENGTHS_SLOTS[1].starts_at, ends_at: "x" } }],
  });
  await page.getByRole("button", { name: "Book a Meeting" }).click();
  await page.getByRole("button", { name: "9:30 AM" }).click();
  assert.equal(await page.getByRole("radio").count(), 1);
  assert.equal(await page.getByLabel("14 minutes").isChecked(), true);
  await page.getByPlaceholder("Your name").fill("Ann Example");
  await page.getByPlaceholder("Your email").fill("ann@example.com");
  await page.getByRole("button", { name: "Book →" }).click();
  await page.getByText("14 minutes.").waitFor();
  assert.equal(booked[0].minutes, 14);
  await page.close();

  const plain = await openPage({
    availability: () => [200, { data: { type: TYPE, slots: SLOTS } }],
    book: () => [500, {}],
  });
  await plain.page.getByRole("button", { name: "Book a Meeting" }).click();
  await plain.page.getByRole("button", { name: "9:00 AM" }).click();
  await plain.page.getByPlaceholder("Your name").waitFor();
  assert.equal(await plain.page.getByRole("radio").count(), 0);
  assert.equal(await plain.page.locator("#bookingLengths").isVisible(), false);
  await plain.page.close();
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

// The availability pop-up: no Turnstile, the next two weeks from a fixed
// "now", so the slot on Jan 25 is out of reach.
const NOW = new Date("2027-01-05T12:00:00Z");
const FAR_SLOT = { starts_at: "2027-01-25T16:00:00Z", ends_at: "2027-01-25T17:00:00Z" };

async function openAvailability(slots, type = TYPE) {
  const { page } = await openPage(
    { availability: () => (slots ? [200, { data: { type, slots } }] : [502, {}]), book: () => [500, {}] },
    { now: NOW },
  );
  await page.getByRole("button", { name: "View my availability" }).click();
  return { page, dialog: page.getByRole("dialog", { name: "My availability" }) };
}

async function copied(page, dialog) {
  await dialog.getByRole("button", { name: "Copy my availability" }).click();
  await dialog.getByText("Copied.").waitFor();
  return page.evaluate(() => navigator.clipboard.readText());
}

test("the availability pop-up lists each day's start and end times and copies them all", async () => {
  const later = [SLOTS[2], FAR_SLOT].map((s) => ({ ...s, lengths: [29] }));
  const { page, dialog } = await openAvailability([...LENGTHS_SLOTS, ...later], LENGTHS_TYPE);
  await dialog.getByText("9:00 AM – 9:45 AM").waitFor();
  assert.deepEqual(await dialog.locator("dt").allTextContents(), ["Fri, Jan 8", "Tue, Jan 12"]);
  assert.deepEqual(await dialog.locator("dd").allTextContents(), ["9:00 AM – 9:45 AM", "10:00 AM – 10:30 AM"]);
  assert.equal(await dialog.getByText(/General meeting|minutes/).count(), 0);

  const text = await copied(page, dialog);
  assert.match(text, /in Central Time:/);
  assert.match(text, /Fri, Jan 8: 9:00 AM – 9:45 AM\nTue, Jan 12: 10:00 AM – 10:30 AM\n/);
  assert.doesNotMatch(text, /Jan 25|General meeting|minutes/);
  assert.match(text, /Book a time: http:\/\/localhost:4329\/booking\/$/);
  await page.close();
});

test("a change of time zone shows and copies the availability in it", async () => {
  const { page, dialog } = await openAvailability(SLOTS);
  await dialog.getByText("9:00 AM – 10:00 AM").waitFor();
  const zones = dialog.getByLabel("Time zone");
  assert.equal(await zones.locator("option:checked").textContent(), "Central Time (Chicago)");
  await zones.selectOption({ label: "Eastern Time (New York)" });
  await dialog.getByText("10:00 AM – 11:00 AM").waitFor();
  assert.equal(await dialog.getByText("9:00 AM – 10:00 AM").count(), 0);
  assert.match(await copied(page, dialog), /Fri, Jan 8: 10:00 AM – 11:00 AM, 12:00 PM – 1:00 PM/);
  await page.close();
});

test("the availability pop-up says so when nothing is open or the times cannot be loaded", async () => {
  for (const [slots, message] of [
    [[FAR_SLOT], "No open times in the next two weeks."],
    [null, "Open times could not be loaded just now."],
  ]) {
    const { page, dialog } = await openAvailability(slots);
    await dialog.getByText(message).waitFor();
    assert.equal(await dialog.getByRole("button", { name: "Copy my availability" }).isVisible(), false);
    await page.close();
  }
});

test("the shareable link opens the pop-up, and closing it leaves the booking page", async () => {
  const { page } = await openPage(
    { availability: () => [200, { data: { type: TYPE, slots: SLOTS } }], book: () => [500, {}] },
    { path: "/booking/availability/", now: NOW },
  );
  const dialog = page.getByRole("dialog", { name: "My availability" });
  await dialog.getByText("9:00 AM – 10:00 AM").waitFor();
  assert.equal(await dialog.getByRole("button", { name: /book/i }).count(), 0);
  await dialog.getByRole("button", { name: "Close" }).click();
  await dialog.waitFor({ state: "hidden" });
  await page.waitForURL(`${SITE}/booking/`);
  await page.getByRole("button", { name: "Book a Meeting" }).click();
  await page.getByRole("dialog", { name: "Book a meeting" }).getByRole("button", { name: "9:00 AM" }).waitFor();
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
