// Booking a meeting through the API (GET /v1/booking/types/{id}/availability,
// POST .../bookings): the open times of one booking type, grouped by day in the
// visitor's chosen time zone and laid out as a month calendar, and booking one.
// YouCanBookMe is the engine underneath; the visitor never leaves the site.
//
// A copy of the WCS site's booking library, trimmed to what a free booking
// type needs: no price options, payment or address. The two copies are kept
// in step by hand. This one also offers a type's lengths: when the type's
// YouCanBookMe page lets the booker choose how long the meeting is, the API
// lists the lengths and which are open at each time, and the booking carries
// the length chosen.

/** One length a type can be booked at. */
export interface Length {
  minutes: number;
}

/** What the availability route says of a booking type. */
export interface BookingType {
  id: string;
  title: string;
  person: string;
  /** With lengths, the default's. */
  duration_minutes: number;
  time_zone: string;
  /** The lengths to choose from, the default first; none for one length. */
  lengths?: Length[];
}

export interface Slot {
  starts_at: string;
  ends_at: string;
  /** With lengths, the minutes open at this time. */
  lengths?: number[];
}

export interface Availability {
  type: BookingType;
  slots: Slot[];
}

/** One day's open times, in the time zone they are shown in. */
export interface Day {
  key: string;
  label: string;
  slots: { starts_at: string; label: string }[];
}

/** The open times grouped by day, in ``timeZone`` (the visitor's choice), in order. */
export function groupByDay(slots: Slot[], timeZone: string, locale = "en-US"): Day[] {
  const dayKey = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const dayLabel = new Intl.DateTimeFormat(locale, {
    timeZone,
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  const timeLabel = new Intl.DateTimeFormat(locale, {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
  });
  const days = new Map<string, Day>();
  const ordered = [...slots].sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  for (const slot of ordered) {
    const at = new Date(slot.starts_at);
    const key = dayKey.format(at);
    let day = days.get(key);
    if (!day) {
      day = { key, label: dayLabel.format(at), slots: [] };
      days.set(key, day);
    }
    day.slots.push({ starts_at: slot.starts_at, label: timeLabel.format(at) });
  }
  return [...days.values()];
}

/** One open time as the visitor reads it: "Fri, Dec 18 at 9:00 AM". */
export function whenText(startsAt: string, timeZone: string, locale = "en-US"): string {
  const day = groupByDay([{ starts_at: startsAt, ends_at: startsAt }], timeZone, locale)[0];
  return `${day?.label} at ${day?.slots[0]?.label}`;
}

/** The visitor's own time zone, or ``fallback`` when the browser does not say. */
export function visitorTimeZone(fallback: string): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || fallback;
  } catch {
    return fallback;
  }
}

/** The zones offered first, west to east. */
const COMMON_ZONES = [
  "Pacific/Honolulu",
  "America/Anchorage",
  "America/Los_Angeles",
  "America/Denver",
  "America/Phoenix",
  "America/Chicago",
  "America/New_York",
  "America/Halifax",
  "America/Sao_Paulo",
  "Europe/London",
  "Europe/Paris",
  "Europe/Athens",
  "Asia/Dubai",
  "Asia/Kolkata",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney",
  "Pacific/Auckland",
];

/** A time zone as the visitor reads it: "Central Time". */
export function timeZoneLabel(timeZone: string, locale = "en-US"): string {
  try {
    const name = new Intl.DateTimeFormat(locale, { timeZone, timeZoneName: "longGeneric" })
      .formatToParts(new Date())
      .find((part) => part.type === "timeZoneName")?.value;
    // A zone without a name of its own reads as its offset, except UTC.
    if (name) return timeZone === "UTC" ? "UTC" : name;
  } catch {
    // An unknown zone, or a browser without these names: the id will do.
  }
  return timeZone.replaceAll("_", " ");
}

/** One time zone to pick: its id, and "Central Time (Chicago)". */
export interface ZoneOption {
  value: string;
  label: string;
}

/** The time zones a visitor can pick from: ``own`` and the common ones, then
 * the rest by city. */
export function timeZoneChoices(own: string): { common: ZoneOption[]; others: ZoneOption[] } {
  let all: string[] = [];
  try {
    all = Intl.supportedValuesOf("timeZone");
  } catch {
    // An older browser: the common ones only.
  }
  const city = (zone: string) => zone.slice(zone.lastIndexOf("/") + 1).replaceAll("_", " ");
  const option = (value: string): ZoneOption => {
    const name = timeZoneLabel(value);
    return { value, label: value.includes("/") ? `${name} (${city(value)})` : name };
  };
  const first = [...new Set([own, ...COMMON_ZONES])];
  // Browsers may list a zone under its older id (Asia/Calcutta).
  const canonical = (zone: string) => {
    try {
      return new Intl.DateTimeFormat("en-US", { timeZone: zone }).resolvedOptions().timeZone;
    } catch {
      return zone;
    }
  };
  const taken = new Set([...first, ...first.map(canonical)]);
  return {
    common: first.map(option),
    others: all
      .filter((zone) => !taken.has(zone))
      .sort((a, b) => city(a).localeCompare(city(b)))
      .map((zone) => ({ value: zone, label: `${city(zone)} (${timeZoneLabel(zone)})` })),
  };
}

/** The month ("2027-01") a day key ("2027-01-08") falls in. */
export function monthOf(dayKey: string): string {
  return dayKey.slice(0, 7);
}

/** The month ``by`` months on from ``month`` (back, when negative). */
export function shiftMonth(month: string, by: number): string {
  const [year, m] = month.split("-").map(Number);
  const at = new Date(Date.UTC(year, m - 1 + by, 1));
  return `${at.getUTCFullYear()}-${String(at.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** A month as the visitor reads it: "January 2027". */
export function monthLabel(month: string, locale = "en-US"): string {
  const [year, m] = month.split("-").map(Number);
  return new Intl.DateTimeFormat(locale, { timeZone: "UTC", month: "long", year: "numeric" }).format(
    new Date(Date.UTC(year, m - 1, 1)),
  );
}

/** A month's calendar: weeks of seven days, Sunday first. A day is its key
 * ("2027-01-08"), or null before the first and after the last of the month. */
export function monthWeeks(month: string): (string | null)[][] {
  const [year, m] = month.split("-").map(Number);
  const lead = new Date(Date.UTC(year, m - 1, 1)).getUTCDay();
  const length = new Date(Date.UTC(year, m, 0)).getUTCDate();
  const cells: (string | null)[] = Array(lead).fill(null);
  for (let d = 1; d <= length; d++) cells.push(`${month}-${String(d).padStart(2, "0")}`);
  while (cells.length % 7) cells.push(null);
  const weeks: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/** The lengths open at one time, shortest first; none for a type with one
 * length. */
export function openLengths(availability: Availability, startsAt: string): number[] {
  if (!availability.type.lengths?.length) return [];
  const slot = availability.slots.find((s) => s.starts_at === startsAt);
  return [...(slot?.lengths ?? [])].sort((a, b) => a - b);
}

/** The length chosen first at a time: the type's default when it is open
 * then, else the shortest open. */
export function defaultLength(availability: Availability, open: number[]): number | undefined {
  const preferred = availability.type.lengths?.[0]?.minutes;
  return preferred !== undefined && open.includes(preferred) ? preferred : open[0];
}

/** A length as the visitor reads it: "29 minutes". */
export function lengthLabel(minutes: number): string {
  return `${minutes} minutes`;
}

/** How long the type's bookings last, as the visitor reads it: "60 minutes",
 * or "14, 29 or 44 minutes" for a type with lengths. */
export function lengthsText(type: BookingType): string {
  const all = (type.lengths ?? []).map((l) => l.minutes).sort((a, b) => a - b);
  if (all.length < 2) return lengthLabel(type.duration_minutes);
  return `${all.slice(0, -1).join(", ")} or ${all[all.length - 1]} minutes`;
}

/** How many days ahead the shared availability reaches. */
export const AVAILABILITY_DAYS = 14;

const MINUTE = 60_000;

/** One day of the shared availability: the stretches of time open on it, as
 * the visitor reads them ("11:00 AM – 7:00 PM"). */
export interface OpenDay {
  key: string;
  label: string;
  ranges: string[];
}

/** The day ``at`` falls on in ``timeZone``. */
function dayAt(at: number, timeZone: string, locale: string): Day {
  const iso = new Date(at).toISOString();
  return groupByDay([{ starts_at: iso, ends_at: iso }], timeZone, locale)[0];
}

/** The stretches of time open from today through ``AVAILABILITY_DAYS`` days on,
 * by the day they start on in ``timeZone``; days without any are left out.
 *
 * Booking times that overlap or follow on from each other make one stretch,
 * ending when the longest meeting in it would. Meetings may stop a minute
 * short of the hour (29 minutes, 59 minutes), so ends round up to five. */
export function openDays(availability: Availability, timeZone: string, now: Date, locale = "en-US"): OpenDay[] {
  const stretches: { from: number; to: number }[] = [];
  const ordered = availability.slots
    .map((slot) => {
      const from = new Date(slot.starts_at).getTime();
      const longest = Math.max(...(slot.lengths?.length ? slot.lengths : [availability.type.duration_minutes]));
      const step = 5 * MINUTE;
      return { from, to: Math.ceil((from + longest * MINUTE) / step) * step };
    })
    .filter((s) => s.from >= now.getTime())
    .sort((a, b) => a.from - b.from);
  for (const s of ordered) {
    const last = stretches[stretches.length - 1];
    if (last && s.from <= last.to) last.to = Math.max(last.to, s.to);
    else stretches.push(s);
  }

  const time = new Intl.DateTimeFormat(locale, { timeZone, hour: "numeric", minute: "2-digit" });
  // Whole days, so the last one is not cut off at the present time of day.
  const lastKey = dayAt(now.getTime() + AVAILABILITY_DAYS * 24 * 60 * MINUTE, timeZone, locale).key;
  const days = new Map<string, OpenDay>();
  for (const { from, to } of stretches) {
    const { key, label } = dayAt(from, timeZone, locale);
    if (key > lastKey) break;
    const day = days.get(key) ?? { key, label, ranges: [] };
    day.ranges.push(`${time.format(from)} – ${time.format(to)}`);
    days.set(key, day);
  }
  return [...days.values()];
}

/** The same days as plain text for an email, naming the time zone and ending
 * with ``bookUrl``. */
export function availabilityText(
  availability: Availability,
  timeZone: string,
  now: Date,
  bookUrl: string,
  locale = "en-US",
): string {
  return [
    `${availability.type.person}'s availability for the next ${AVAILABILITY_DAYS / 7} weeks, in ${timeZoneLabel(timeZone)}:`,
    "",
    ...openDays(availability, timeZone, now, locale).map((day) => `${day.label}: ${day.ranges.join(", ")}`),
    "",
    `Book a time: ${bookUrl}`,
  ].join("\n");
}

/** The booking request's body; the length only when one was chosen. */
export function bookingBody(input: {
  startsAt: string;
  name: string;
  email: string;
  turnstileToken: string;
  minutes?: number;
}): Record<string, string | number> {
  const body: Record<string, string | number> = {
    starts_at: input.startsAt,
    name: input.name.trim(),
    email: input.email.trim(),
    turnstile_token: input.turnstileToken,
  };
  if (input.minutes !== undefined) body.minutes = input.minutes;
  return body;
}

/** What the visitor is told when a booking is refused, by the API's error code. */
export function bookingError(status: number, code?: string): string {
  if (status === 409 || code === "slot_taken") {
    return "That time was just taken. Pick another one.";
  }
  if (code === "challenge_failed") return "The spam check did not pass. Try again.";
  if (code === "invalid_length") return "That length is not offered. Pick another one.";
  if (status === 422) return "Check your name, email and the time chosen, then try again.";
  return "The booking could not be made just now. Try again in a moment, or use the contact page.";
}

function apiError(body: unknown): string | undefined {
  if (body && typeof body === "object" && "error" in body) {
    const error = (body as { error?: { code?: unknown } }).error;
    if (error && typeof error.code === "string") return error.code;
  }
  return undefined;
}

/** A type's open times. Throws with a visitor-facing message on failure. */
export async function fetchAvailability(
  apiBase: string,
  typeId: string,
  fetcher: typeof fetch = fetch,
): Promise<Availability> {
  const base = apiBase.replace(/\/$/, "");
  const failed = new Error("Open times could not be loaded just now. Try again in a moment.");
  let res: Response;
  try {
    res = await fetcher(`${base}/v1/booking/types/${encodeURIComponent(typeId)}/availability`, {
      headers: { accept: "application/json" },
    });
  } catch {
    throw failed;
  }
  if (!res.ok) throw failed;
  return (await res.json()).data as Availability;
}

export type BookResult =
  | { ok: true; bookingId: string; startsAt: string; endsAt: string }
  | { ok: false; status: number; message: string };

/** Book one open time. Never throws for a refusal: it says why instead. */
export async function book(
  apiBase: string,
  typeId: string,
  body: Record<string, string | number>,
  fetcher: typeof fetch = fetch,
): Promise<BookResult> {
  const base = apiBase.replace(/\/$/, "");
  let res: Response;
  try {
    res = await fetcher(`${base}/v1/booking/types/${encodeURIComponent(typeId)}/bookings`, {
      method: "POST",
      headers: { "Content-Type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    return { ok: false, status: 0, message: bookingError(0) };
  }
  const json = await res.json().catch(() => null);
  if (!res.ok) return { ok: false, status: res.status, message: bookingError(res.status, apiError(json)) };
  const data = json.data;
  return { ok: true, bookingId: data.booking_id, startsAt: data.starts_at, endsAt: data.ends_at };
}
