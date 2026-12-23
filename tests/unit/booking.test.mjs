// Booking a meeting: days and times in the visitor's chosen time zone, the
// month calendar, the request, and what a refusal tells the visitor. Runs on
// Node's built-in type stripping (Node >= 22.18).

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  availabilityText,
  book,
  bookingBody,
  bookingError,
  defaultLength,
  fetchAvailability,
  groupByDay,
  lengthLabel,
  lengthsText,
  monthLabel,
  monthOf,
  monthWeeks,
  openDays,
  openLengths,
  shiftMonth,
  timeZoneChoices,
  timeZoneLabel,
  visitorTimeZone,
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

test("a month's calendar runs Sunday first, with blanks outside the month", () => {
  const weeks = monthWeeks("2027-01");
  // January 2027 starts on a Friday and has 31 days.
  assert.equal(weeks.length, 6);
  assert.deepEqual(weeks[0], [null, null, null, null, null, "2027-01-01", "2027-01-02"]);
  assert.equal(weeks[5][0], "2027-01-31");
  assert.deepEqual(weeks[5].slice(1), [null, null, null, null, null, null]);
  assert.ok(weeks.every((w) => w.length === 7));
  // February 2026 starts on a Sunday and fills exactly four weeks.
  assert.equal(monthWeeks("2026-02").length, 4);
});

test("months step across years and read as words", () => {
  assert.equal(monthOf("2026-12-18"), "2026-12");
  assert.equal(shiftMonth("2026-12", 1), "2027-01");
  assert.equal(shiftMonth("2027-01", -1), "2026-12");
  assert.equal(monthLabel("2027-01"), "January 2027");
});

test("the visitor picks from their own time zone, the common ones, then the rest by city", () => {
  const { common, others } = timeZoneChoices("America/Detroit");
  assert.deepEqual(common[0], { value: "America/Detroit", label: "Eastern Time (Detroit)" });
  assert.ok(common.some((z) => z.label === "Central Time (Chicago)"));
  assert.ok(others.some((z) => z.value === "Africa/Nairobi" && z.label === "Nairobi (East Africa Time)"));
  const values = [...common, ...others].map((z) => z.value);
  assert.equal(new Set(values).size, values.length);
  // One zone under two ids is offered once.
  assert.equal(values.includes("Asia/Calcutta"), false);
  assert.equal(timeZoneChoices("America/Chicago").common.filter((z) => z.value === "America/Chicago").length, 1);
});

test("a time zone reads as its name, or its id when it has none", () => {
  assert.equal(timeZoneLabel("America/New_York"), "Eastern Time");
  assert.equal(timeZoneLabel("America/Phoenix"), "Mountain Standard Time");
  assert.equal(timeZoneLabel("UTC"), "UTC");
  assert.equal(timeZoneLabel("Etc/Unknown_Zone"), "Etc/Unknown Zone");
});

test("the visitor's own time zone is the browser's", () => {
  assert.equal(visitorTimeZone("America/Chicago"), Intl.DateTimeFormat().resolvedOptions().timeZone);
});

test("the same open time lands on the day and hour of the zone it is shown in", () => {
  const slots = [{ starts_at: "2026-12-19T05:00:00Z", ends_at: "2026-12-19T06:00:00Z" }];
  assert.deepEqual(
    groupByDay(slots, "America/Chicago").map((d) => [d.key, d.slots[0].label]),
    [["2026-12-18", "11:00 PM"]],
  );
  assert.deepEqual(
    groupByDay(slots, "America/New_York").map((d) => [d.key, d.slots[0].label]),
    [["2026-12-19", "12:00 AM"]],
  );
  assert.equal(whenText("2026-12-19T05:00:00Z", "America/New_York"), "Sat, Dec 19 at 12:00 AM");
});

const LENGTHS = {
  type: { ...TYPE, duration_minutes: 29, lengths: [29, 14, 44, 59].map((minutes) => ({ minutes, prices: [] })) },
  slots: [
    { starts_at: "2027-01-08T15:00:00Z", ends_at: "2027-01-08T15:29:00Z", lengths: [29, 14, 44] },
    { starts_at: "2027-01-08T15:30:00Z", ends_at: "2027-01-08T15:44:00Z", lengths: [14] },
  ],
};

test("the lengths open at a time read shortest first, and a type with one length has none", () => {
  assert.deepEqual(openLengths(LENGTHS, "2027-01-08T15:00:00Z"), [14, 29, 44]);
  assert.deepEqual(openLengths(LENGTHS, "2027-01-08T15:30:00Z"), [14]);
  assert.deepEqual(openLengths(LENGTHS, "2027-01-09T15:00:00Z"), []);
  assert.deepEqual(openLengths({ type: TYPE, slots: [{ starts_at: "x", ends_at: "y" }] }, "x"), []);
});

test("the type's default length is chosen first when open, else the shortest", () => {
  assert.equal(defaultLength(LENGTHS, [14, 29, 44]), 29);
  assert.equal(defaultLength(LENGTHS, [14]), 14);
  assert.equal(defaultLength(LENGTHS, []), undefined);
});

test("lengths read as words", () => {
  assert.equal(lengthLabel(29), "29 minutes");
  assert.equal(lengthsText(LENGTHS.type), "14, 29, 44 or 59 minutes");
  assert.equal(lengthsText(TYPE), "60 minutes");
});

test("the request carries the length only when one was chosen", () => {
  const base = { startsAt: "2027-01-08T15:00:00Z", name: "Ann", email: "a@b.co", turnstileToken: "t" };
  assert.equal(bookingBody({ ...base, minutes: 14 }).minutes, 14);
  assert.equal("minutes" in bookingBody(base), false);
  assert.match(bookingError(422, "invalid_length"), /length is not offered/);
});

const NOW = new Date("2027-01-05T12:00:00Z");
const WEEKS = {
  type: LENGTHS.type,
  slots: [
    { starts_at: "2027-01-04T15:00:00Z", ends_at: "2027-01-04T15:29:00Z", lengths: [29] },
    { starts_at: "2027-01-08T15:00:00Z", ends_at: "2027-01-08T15:29:00Z", lengths: [29, 14, 44] },
    { starts_at: "2027-01-08T15:30:00Z", ends_at: "2027-01-08T15:44:00Z", lengths: [14] },
    { starts_at: "2027-01-12T16:00:00Z", ends_at: "2027-01-12T16:29:00Z", lengths: [29] },
    { starts_at: "2027-01-19T11:00:00Z", ends_at: "2027-01-19T11:29:00Z", lengths: [29] },
    { starts_at: "2027-01-25T16:00:00Z", ends_at: "2027-01-25T16:29:00Z", lengths: [29] },
  ],
};

test("open days hold the next two weeks as start and end times", () => {
  assert.deepEqual(
    openDays(WEEKS, "America/Chicago", NOW).map((d) => [d.key, d.label, d.ranges]),
    [
      ["2027-01-08", "Fri, Jan 8", ["9:00 AM – 9:45 AM"]],
      ["2027-01-12", "Tue, Jan 12", ["10:00 AM – 10:30 AM"]],
      ["2027-01-19", "Tue, Jan 19", ["5:00 AM – 5:30 AM"]],
    ],
  );
  assert.deepEqual(openDays({ type: TYPE, slots: [] }, "UTC", NOW), []);
});

test("times that follow on make one stretch, and a gap starts another", () => {
  const at = (time, lengths) => ({ starts_at: `2027-01-08T${time}:00Z`, ends_at: "x", lengths });
  const slots = [at("19:00", [14, 29]), at("16:30", [14, 29]), at("16:00", [29]), at("17:00", [14, 29, 44, 59])];
  assert.deepEqual(openDays({ type: LENGTHS.type, slots }, "UTC", NOW)[0].ranges, [
    "4:00 PM – 6:00 PM",
    "7:00 PM – 7:30 PM",
  ]);
  // A type with one length uses it.
  const plain = { type: TYPE, slots: [{ starts_at: "2027-01-08T15:00:00Z", ends_at: "x" }] };
  assert.deepEqual(openDays(plain, "UTC", NOW)[0].ranges, ["3:00 PM – 4:00 PM"]);
});

test("the last day is shown whole, and the day after it not at all", () => {
  const slot = (starts_at) => ({ starts_at, ends_at: "x" });
  const slots = [slot("2027-01-19T10:00:00Z"), slot("2027-01-19T22:00:00Z"), slot("2027-01-20T10:00:00Z")];
  assert.deepEqual(
    openDays({ type: TYPE, slots }, "UTC", NOW).map((d) => [d.label, d.ranges]),
    [["Tue, Jan 19", ["10:00 AM – 11:00 AM", "10:00 PM – 11:00 PM"]]],
  );
});

test("the copied text names the zone, lists the open times and ends with the booking link", () => {
  assert.equal(
    availabilityText(WEEKS, "America/New_York", NOW, "https://x.test/booking/"),
    [
      "Kaiano Levine's availability for the next 2 weeks, in Eastern Time:",
      "",
      "Fri, Jan 8: 10:00 AM – 10:45 AM",
      "Tue, Jan 12: 11:00 AM – 11:30 AM",
      "Tue, Jan 19: 6:00 AM – 6:30 AM",
      "",
      "Book a time: https://x.test/booking/",
    ].join("\n"),
  );
});
