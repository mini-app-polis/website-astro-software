// compareRuleIds() / sortRulesById() order the standards page by rule id.
// Runs on Node's built-in type stripping (Node >= 22.18).

import { test } from "node:test";
import assert from "node:assert/strict";
import { compareRuleIds, sortRulesById } from "../../src/lib/rule-order.ts";

test("rules in file order come out in id order", () => {
  const rules = ["CD-009", "CD-010", "CD-036", "CD-011", "CD-002", "CD-038"].map((id) => ({ id }));
  assert.deepEqual(
    sortRulesById(rules).map((rule) => rule.id),
    ["CD-002", "CD-009", "CD-010", "CD-011", "CD-036", "CD-038"],
  );
});

test("the number compares as a number, not as text", () => {
  assert.ok(compareRuleIds("CD-9", "CD-10") < 0);
  assert.ok(compareRuleIds("CD-100", "CD-99") > 0);
});

test("the prefix orders first", () => {
  const rules = ["XSTACK-001", "API-011", "AUTH-002", "API-004"].map((id) => ({ id }));
  assert.deepEqual(sortRulesById(rules).map((rule) => rule.id), ["API-004", "API-011", "AUTH-002", "XSTACK-001"]);
});

test("an id with no number sorts after its prefix's numbered ids", () => {
  assert.ok(compareRuleIds("CD", "CD-001") > 0);
});

test("sortRulesById leaves its input as it was", () => {
  const rules = [{ id: "CD-010" }, { id: "CD-002" }];
  sortRulesById(rules);
  assert.deepEqual(rules.map((rule) => rule.id), ["CD-010", "CD-002"]);
});
