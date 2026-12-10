/**
 * Display order for standards rules: by id, prefix first, then number.
 *
 * The standards files keep related rules together, so the catalog lists
 * them in file order (CD-036 sits beside CD-010). Readers look rules up by
 * id, so the site orders them by id. The number compares as a number, so
 * CD-9 comes before CD-10; an id with no number sorts after the numbered
 * ones of its prefix.
 */

interface IdParts {
  prefix: string;
  number: number;
}

function parts(id: string): IdParts {
  const match = /^(.*?)-?(\d+)$/.exec(id.trim());
  if (!match) return { prefix: id.trim().toUpperCase(), number: Number.POSITIVE_INFINITY };
  return { prefix: match[1].toUpperCase(), number: Number(match[2]) };
}

/** Compare two rule ids for display: prefix alphabetically, then number. */
export function compareRuleIds(a: string, b: string): number {
  const left = parts(a);
  const right = parts(b);
  if (left.prefix !== right.prefix) return left.prefix < right.prefix ? -1 : 1;
  if (left.number !== right.number) return left.number < right.number ? -1 : 1;
  return a.localeCompare(b);
}

/** A copy of the rules in display order. */
export function sortRulesById<T extends { id: string }>(rules: T[]): T[] {
  return [...rules].sort((a, b) => compareRuleIds(a.id, b.id));
}
