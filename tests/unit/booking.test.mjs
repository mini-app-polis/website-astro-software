// Booking a meeting: days and times in the booked person's time zone, the
// request, and what a refusal tells the visitor. Runs on Node's built-in
// type stripping (Node >= 22.18).

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  book,
  bookingBody,
  bookingError,
  fetchAvailability,
  groupByDay,
  whenText,
} from "../../src/lib/booking.ts";

const TYPE = {
  id: "general-meeting",
  title: "General meeting",
  person: "Kaiano Levine",
  duration_minutes: 60,
  time_zone: "America/Chicago",
};

function respond(status, body) {
  return async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

test("open times are grouped by day in the person's time zone, in order", () => {
  const days = groupByDay(
    [
      { starts_at: "2026-12-19T15:00:00Z", ends_at: "2026-12-19T16:00:00Z" },
      { starts_at: "2026-12-18T15:00:00Z", ends_at: "2026-12-18T16:00:00Z" },
      // 11pm on the 18th in Chicago, though the 19th in UTC.
      { starts_at: "2026-12-19T05:00:00Z", ends_at: "2026-12-19T06:00:00Z" },
    ],
    "America/Chicago",
  );
  assert.deepEqual(
    days.map((d) => [d.key, d.slots.map((s) => s.label)]),
    [
      ["2026-12-18", ["9:00 AM", "11:00 PM"]],
      ["2026-12-19", ["9:00 AM"]],
    ],
  );
  assert.equal(days[0].label, "Fri, Dec 18");
  assert.deepEqual(groupByDay([], "America/Chicago"), []);
});

test("one open time reads as its day and time", () => {
  assert.equal(whenText("2026-12-18T15:00:00Z", "America/Chicago"), "Fri, Dec 18 at 9:00 AM");
});

test("the request trims what was typed", () => {
  assert.deepEqual(
    bookingBody({ startsAt: "2026-12-18T15:00:00Z", name: " Ann ", email: " ann@example.com ", turnstileToken: "tok" }),
    { starts_at: "2026-12-18T15:00:00Z", name: "Ann", email: "ann@example.com", turnstile_token: "tok" },
  );
});

test("a refusal tells the visitor what to do", () => {
  assert.match(bookingError(409, "slot_taken"), /just taken/);
  assert.match(bookingError(400, "challenge_failed"), /spam check/);
  assert.match(bookingError(422, "validation_error"), /name, email/);
  assert.match(bookingError(502, "booking_failed"), /contact page/);
  assert.match(bookingError(0), /contact page/);
});

test("availability is read from the type's route, and a failure says so", async () => {
  let asked = "";
  const fetcher = async (url) => {
    asked = url;
    return respond(200, { data: { type: TYPE, slots: [] } })();
  };
  const got = await fetchAvailability("https://api.example.com/", "general-meeting", fetcher);
  assert.equal(asked, "https://api.example.com/v1/booking/types/general-meeting/availability");
  assert.equal(got.type.title, TYPE.title);
  await assert.rejects(fetchAvailability("https://api.example.com", "x", respond(502, {})), /could not be loaded/);
  await assert.rejects(
    fetchAvailability("https://api.example.com", "x", async () => {
      throw new TypeError("network");
    }),
    /could not be loaded/,
  );
});

test("a booking answers with its id, or why it was refused", async () => {
  const body = bookingBody({ startsAt: "2026-12-18T15:00:00Z", name: "Ann", email: "a@b.co", turnstileToken: "t" });
  let sent = null;
  const done = await book("https://api.example.com", "general-meeting", body, async (url, init) => {
    sent = { url, method: init.method, body: JSON.parse(init.body) };
    return respond(200, {
      data: { booking_id: "bk_1", starts_at: "2026-12-18T15:00:00Z", ends_at: "2026-12-18T16:00:00Z" },
    })();
  });
  assert.equal(sent.url, "https://api.example.com/v1/booking/types/general-meeting/bookings");
  assert.equal(sent.method, "POST");
  assert.deepEqual(sent.body, body);
  assert.deepEqual(done, { ok: true, bookingId: "bk_1", startsAt: "2026-12-18T15:00:00Z", endsAt: "2026-12-18T16:00:00Z" });

  const taken = await book("https://api.example.com", "general-meeting", body, respond(409, { error: { code: "slot_taken" } }));
  assert.deepEqual([taken.ok, taken.status], [false, 409]);
  assert.match(taken.message, /just taken/);

  const offline = await book("https://api.example.com", "general-meeting", body, async () => {
    throw new TypeError("network");
  });
  assert.deepEqual([offline.ok, offline.status], [false, 0]);
});
