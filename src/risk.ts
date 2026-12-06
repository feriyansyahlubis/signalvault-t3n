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
 * daily_loss_pct <= max_daily_loss_pct, open_risk_pct <= max_open_risk_pct.
 * Boundary values pass (<= / >=).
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
}

export interface CheckAnswers {
  answers: Record<string, boolean>;
  allPassed: boolean;
}

/** Build the `check` input for a signal. Daily/open risk come from the
 *  caller's own (non-sealed) bookkeeping; the demo passes 0 / the signal's
 *  own size, which is the conservative reading. */
export function rulesForSignal(
  signal: Signal,
  dailyLossPct = 0,
  openRiskPct: number | null = null,
): CheckRules {
  return {
    position_pct: signal.suggestedRiskPct,
    leverage: signal.suggestedLeverage,
    pair: signal.pair,
    risk_reward: signal.rr,
    daily_loss_pct: dailyLossPct,
    open_risk_pct: openRiskPct ?? signal.suggestedRiskPct,
  };
}

/** Local mirror of the contract's `evaluate` — demo mode only. */
export function evaluateLocally(profile: RiskProfile, rules: CheckRules): CheckAnswers {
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
  return { answers, allPassed: Object.values(answers).every(Boolean) };
}

/** A signal annotated with its risk-check outcome. */
export type CheckedSignal = Signal & {
  check: CheckAnswers;
  /** "live-tee" = answered inside the enclave; "local-demo" = mirror. */
  checkMode: "live-tee" | "local-demo";
};
