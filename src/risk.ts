/**
 * Risk checking — the bridge between a signal and the sealed profile.
 *
 * LIVE mode: the agent calls the TEE contract `check` via `invoke()` with
 * the user's `pii_did`. The contract reads the profile sealed under that
 * DID and returns booleans only. The server never sees the profile.
 *
 * LOCAL (demo) mode: the same rule semantics are evaluated in-process
 * against one of the public DEMO_PROFILES. This mirror exists so the
 * dashboard works with no credentials at all; every result it produces is
 * labelled `mode: "local-demo"` and the profile used is public, never a
 * real user's.
 *
 * The mirror MUST stay in lock-step with contract/src/logic.rs:
 * position_pct <= max_position_pct, leverage <= max_leverage,
 * pair not blacklisted, risk_reward >= min_risk_reward,
 * daily_loss_pct <= max_daily_loss_pct, open_risk_pct <= max_open_risk_pct,
 * plus the v0.2.0 commit rule: cumulative booked risk today +
 * commit_risk_pct <= max_daily_risk_pct (the `daily_risk` answer), booked
 * only when every rule passes. Boundary values pass (<= / >=).
 */

import type { RiskProfile } from "./config.js";
import type { Signal } from "./signals.js";

export interface CheckRules {
  position_pct: number;
  leverage: number;
  pair: string;
  risk_reward: number;
  daily_loss_pct: number;
  open_risk_pct: number;
  /** Risk to book in the enclave for this trade (% of account). */
  commit_risk_pct?: number;
  /** UTC day the commit belongs to (YYYY-MM-DD). Defaults to today. */
  day?: string;
}

export interface CheckAnswers {
  answers: Record<string, boolean>;
  allPassed: boolean;
  /** True when a commit was booked (in-enclave, or in the demo ledger). */
  committed?: boolean;
  /** Daily budget left AFTER this call, % of account (undefined: no budget). */
  dailyRiskRemaining?: number;
}

/** In-memory mirror of the contract's per-DID per-day booked-risk map.
 *  Demo mode only: keyed by profile name + day, because the public demo
 *  profiles are shared by every visitor trying the demo. */
export class DailyRiskLedger {
  private totals = new Map<string, number>();

  cumulative(profileKey: string, day: string): number {
    return this.totals.get(`${profileKey}:${day}`) ?? 0;
  }

  book(profileKey: string, day: string, amount: number): void {
    const key = `${profileKey}:${day}`;
    this.totals.set(key, (this.totals.get(key) ?? 0) + amount);
  }
}

export function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Build the `check` input for a signal. Daily/open risk come from the
 *  caller's own (non-sealed) bookkeeping; the demo passes 0 / the signal's
 *  own size, which is the conservative reading. Pass `commitRiskPct` to
 *  turn the check into a commit (books the risk when everything passes). */
export function rulesForSignal(
  signal: Signal,
  dailyLossPct = 0,
  openRiskPct: number | null = null,
  commitRiskPct?: number,
): CheckRules {
  const rules: CheckRules = {
    position_pct: signal.suggestedRiskPct,
    leverage: signal.suggestedLeverage,
    pair: signal.pair,
    risk_reward: signal.rr,
    daily_loss_pct: dailyLossPct,
    open_risk_pct: openRiskPct ?? signal.suggestedRiskPct,
  };
  if (commitRiskPct !== undefined) {
    rules.commit_risk_pct = commitRiskPct;
    rules.day = todayUtc();
  }
  return rules;
}

/** Local mirror of the contract's `evaluate` + commit logic — demo only.
 *  `ledger` + `profileKey` reproduce the in-enclave daily booking:
 *  a commit books only when every rule passes AND the daily budget
 *  allows it; a rejected commit books nothing. */
export function evaluateLocally(
  profile: RiskProfile,
  rules: CheckRules,
  ledger?: DailyRiskLedger,
  profileKey = "demo",
): CheckAnswers {
  const answers: Record<string, boolean> = {
    position_pct: rules.position_pct <= profile.max_position_pct,
    leverage: rules.leverage <= profile.max_leverage,
    pair: !profile.blacklisted_pairs
      .map((p) => p.toUpperCase())
      .includes(rules.pair.toUpperCase()),
    risk_reward: rules.risk_reward >= profile.min_risk_reward,
    daily_loss_pct: rules.daily_loss_pct <= profile.max_daily_loss_pct,
    open_risk_pct: rules.open_risk_pct <= profile.max_open_risk_pct,
  };
  const basePassed = Object.values(answers).every(Boolean);

  let committed = false;
  let dailyRiskRemaining: number | undefined;
  if (rules.commit_risk_pct !== undefined) {
    const cap = profile.max_daily_risk_pct;
    const commit = rules.commit_risk_pct;
    const day = rules.day ?? todayUtc();
    if (cap === undefined) {
      // No budget in the profile: commit is a no-op pass, like the contract.
      answers.daily_risk = true;
    } else if (!Number.isFinite(commit) || commit <= 0) {
      answers.daily_risk = false;
    } else {
      const cumulative = ledger?.cumulative(profileKey, day) ?? 0;
      const within = cumulative + commit <= cap;
      answers.daily_risk = within;
      if (basePassed && within) {
        ledger?.book(profileKey, day, commit);
        committed = true;
        dailyRiskRemaining = cap - (cumulative + commit);
      } else {
        dailyRiskRemaining = cap - cumulative;
      }
    }
    if (dailyRiskRemaining === undefined && cap !== undefined) {
      const cumulative = ledger?.cumulative(profileKey, day) ?? 0;
      dailyRiskRemaining = cap - cumulative;
    }
  } else if (profile.max_daily_risk_pct !== undefined) {
    const day = todayUtc();
    dailyRiskRemaining =
      profile.max_daily_risk_pct - (ledger?.cumulative(profileKey, day) ?? 0);
  }

  return {
    answers,
    allPassed: Object.values(answers).every(Boolean),
    committed,
    dailyRiskRemaining,
  };
}

/** A signal annotated with its risk-check outcome. */
export type CheckedSignal = Signal & {
  check: CheckAnswers;
  /** "live-tee" = answered inside the enclave; "local-demo" = mirror. */
  checkMode: "live-tee" | "local-demo";
};
