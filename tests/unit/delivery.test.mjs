// The delivery panel's formatting. Runs on Node's built-in type stripping
// (Node >= 22.18).

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  compareDelivery,
  formatDuration,
  formatPerWeek,
  formatRate,
  recoveryHint,
} from "../../src/lib/delivery.ts";

test("formatDuration shows the two largest units", () => {
  assert.equal(formatDuration(45), "45s");
  assert.equal(formatDuration(200), "3m 20s");
  assert.equal(formatDuration(180), "3m");
  assert.equal(formatDuration(2 * 3600 + 5 * 60), "2h 5m");
  assert.equal(formatDuration(3 * 86400 + 4 * 3600 + 59), "3d 4h");
  assert.equal(formatDuration(86400), "1d");
});

test("formatDuration renders a missing or invalid value as a dash", () => {
  assert.equal(formatDuration(null), "—");
  assert.equal(formatDuration(undefined), "—");
  assert.equal(formatDuration(-1), "—");
});

test("formatRate and formatPerWeek", () => {
  assert.equal(formatRate(0.333), "33%");
  assert.equal(formatRate(0), "0%");
  assert.equal(formatRate(null), "—");
  assert.equal(formatPerWeek(2.333), "2.3/wk");
  assert.equal(formatPerWeek(0), "0/wk");
});

test("recoveryHint counts recoveries, or says why there are none", () => {
  const hint = (deployments, verified_releases, restores) =>
    recoveryHint({ deployments, verified_releases, restores });
  assert.equal(hint(5, 4, 1), "median of 1 recovery");
  assert.equal(hint(9, 6, 2), "median of 2 recoveries");
  assert.equal(hint(5, 5, 0), "no failed deployments");
  assert.equal(hint(5, 4, 0), "not recovered yet");
});

test("compareDelivery puts a failing main first, then sorts by name", () => {
  const row = (name, failing_streak) => ({ org: "mini-app-polis", name, failing_streak });
  const sorted = [row("b-cog", 0), row("a-cog", 0), row("z-cog", 2)].sort(compareDelivery);
  assert.deepEqual(
    sorted.map((r) => r.name),
    ["z-cog", "a-cog", "b-cog"],
  );
});
