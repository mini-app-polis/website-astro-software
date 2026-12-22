/**
 * Delivery figures for Pipeline Health, from `GET /v1/pipeline/delivery`.
 *
 * The API computes them per public repository on the canonical pipeline,
 * from its runs on main in the window: four of DORA's delivery metrics
 * (deployment frequency, change lead time, change fail rate and failed
 * deployment recovery time, which the API calls time to restore), plus each
 * stage's runs, failures and median duration. This module only shapes them
 * for display; every export here is pure.
 */

export interface StageSummary {
  stage: string;
  runs: number;
  failures: number;
  median_duration_secs: number | null;
  last_conclusion: string;
}

export interface RepoDelivery {
  org: string;
  name: string;
  runs: number;
  deployments: number;
  verified_releases: number;
  deployments_per_week: number;
  lead_time_secs: number | null;
  change_failure_rate: number | null;
  time_to_restore_secs: number | null;
  restores: number;
  failing_streak: number;
  failing_since: string | null;
  last_run_at: string | null;
  last_run_url: string | null;
  stages: StageSummary[];
}

export interface DeliveryPayload {
  window_days: number;
  generated_at: string;
  repositories: RepoDelivery[];
}

const DASH = "—";

/** A duration in seconds as its two largest units: "45s", "3m 20s", "2h 5m", "3d 4h". */
export function formatDuration(secs: number | null | undefined): string {
  if (secs == null || !Number.isFinite(secs) || secs < 0) return DASH;
  const s = Math.round(secs);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m}m ${s % 60}s` : `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d}d ${h % 24}h` : `${d}d`;
}

/** A 0..1 rate as a whole percentage, or a dash when there is none. */
export function formatRate(rate: number | null | undefined): string {
  if (rate == null || !Number.isFinite(rate)) return DASH;
  return `${Math.round(rate * 100)}%`;
}

/** Releases per week, to one decimal place where it has one. */
export function formatPerWeek(perWeek: number | null | undefined): string {
  if (perWeek == null || !Number.isFinite(perWeek)) return DASH;
  const rounded = Math.round(perWeek * 10) / 10;
  return `${rounded}/wk`;
}

/** What the recovery time is a median of, or why there is none. */
export function recoveryHint(
  repo: Pick<RepoDelivery, "deployments" | "verified_releases" | "restores">,
): string {
  if (repo.restores > 0) {
    return `median of ${repo.restores} ${repo.restores === 1 ? "recovery" : "recoveries"}`;
  }
  return repo.deployments > repo.verified_releases
    ? "not recovered yet"
    : "no failed deployments";
}

/** Tailwind classes for a stage's latest conclusion. */
export function conclusionClass(conclusion: string): string {
  switch (conclusion) {
    case "success":
      return "border-emerald-500/30 bg-emerald-500/10 text-emerald-300";
    case "failure":
    case "timed_out":
      return "border-rose-500/30 bg-rose-500/10 text-rose-300";
    default:
      return "border-white/10 bg-white/[0.02] text-slate-400";
  }
}

/** Repositories failing on main first, longest streak first, then by name. */
export function compareDelivery(a: RepoDelivery, b: RepoDelivery): number {
  if (a.failing_streak !== b.failing_streak) return b.failing_streak - a.failing_streak;
  return `${a.org}/${a.name}`.localeCompare(`${b.org}/${b.name}`, undefined, {
    sensitivity: "base",
    numeric: true,
  });
}
