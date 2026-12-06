/**
 * Signal engine — simple, documented, honest.
 *
 * Method (full write-up in docs/SIGNAL-METHOD.md):
 * - 24h return `r24` and 6h return `r6` from hourly closes.
 * - Direction LONG when r24 >= +0.5% and r6 >= 0; SHORT when r24 <= -0.5%
 *   and r6 <= 0; otherwise NEUTRAL (no signal is published).
 * - Score 0–10: 5 base + up to 3 for |r24| (full at a 4% move) + 2 when
 *   the 6h move agrees with the 24h move. Only score >= 6 is published.
 * - Risk: the stop distance is HALF the 24h close range (a transparent
 *   volatility proxy, labelled as such). TP1 = 1.5R, TP2 = 2.5R.
 * - Every published signal proposes a 1% account risk at 3x leverage;
 *   whether it is shown as APPROVED depends on the user's sealed risk
 *   profile (TEE `check` in live mode, local mirror in demo mode).
 *
 * This is a heuristic, not a prediction: it has no backtested accuracy
 * claim, no win-rate promise, and it never executes trades. The dashboard
 * carries that disclaimer on every signal card.
 */

import { PAIRS } from "./config.js";
import { fetchAllMarkets, type PairMarket } from "./market.js";

export type Direction = "LONG" | "SHORT";

export interface Signal {
  id: string;
  pair: string;
  direction: Direction;
  score: number; // 0–10
  entry: number;
  sl: number;
  tp1: number;
  tp2: number;
  /** Risk:reward of TP1 — the conservative figure used in the risk check. */
  rr: number;
  /** Position size the signal proposes, % of account. */
  suggestedRiskPct: number;
  /** Leverage the signal proposes. */
  suggestedLeverage: number;
  /** 24h return and 6h return, as fractions. */
  r24: number;
  r6: number;
  /** Stop distance as a fraction of entry (half the 24h close range). */
  stopPct: number;
  /** Live prices, or true when the sample snapshot was used. */
  sample: boolean;
  priceSource: string;
  bitgetPrice: number | null;
  generatedAt: string;
}

export interface SignalRun {
  signals: Signal[];
  sample: boolean;
  generatedAt: string;
  failed: { pair: string; error: string }[];
}

const MIN_MOVE = 0.005; // 0.5% — minimum 24h move to call a direction
const FULL_STRENGTH_MOVE = 0.04; // 4% 24h move = full strength
const MIN_SCORE = 6;
export const SUGGESTED_RISK_PCT = 1.0;
export const SUGGESTED_LEVERAGE = 3;

function buildSignal(m: PairMarket): Signal | null {
  const closes = m.closes;
  const first = closes[0].price;
  const last = closes[closes.length - 1].price;
  const sixHoursAgo = closes[Math.max(0, closes.length - 7)].price;
  const r24 = (last - first) / first;
  const r6 = (last - sixHoursAgo) / sixHoursAgo;

  let direction: Direction | null = null;
  if (r24 >= MIN_MOVE && r6 >= 0) direction = "LONG";
  else if (r24 <= -MIN_MOVE && r6 <= 0) direction = "SHORT";
  if (!direction) return null;

  const strength = Math.min(1, Math.abs(r24) / FULL_STRENGTH_MOVE);
  const agreement = Math.sign(r6) === Math.sign(r24) ? 2 : 0;
  const score = Math.min(10, Math.round(5 + 3 * strength + agreement));
  if (score < MIN_SCORE) return null;

  const hi = Math.max(...closes.map((c) => c.price));
  const lo = Math.min(...closes.map((c) => c.price));
  const rangePct = (hi - lo) / last;
  const stopPct = 0.5 * rangePct; // half the 24h close range
  const entry = m.price;
  const risk = entry * stopPct;
  const sl = direction === "LONG" ? entry - risk : entry + risk;
  const tp1 = direction === "LONG" ? entry + 1.5 * risk : entry - 1.5 * risk;
  const tp2 = direction === "LONG" ? entry + 2.5 * risk : entry - 2.5 * risk;

  return {
    id: `${m.pair}-${new Date(m.fetchedAt).toISOString().slice(0, 13)}`,
    pair: m.pair,
    direction,
    score,
    entry,
    sl,
    tp1,
    tp2,
    rr: 1.5,
    suggestedRiskPct: SUGGESTED_RISK_PCT,
    suggestedLeverage: SUGGESTED_LEVERAGE,
    r24,
    r6,
    stopPct,
    sample: false,
    priceSource: m.priceSource,
    bitgetPrice: m.bitgetPrice,
    generatedAt: m.fetchedAt,
  };
}

/**
 * Clearly-labelled SAMPLE snapshot, used ONLY when every live source fails.
 * The numbers are a fixed, visibly fake snapshot (round prices, dated
 * 2026-12-07) and every consumer must render the SAMPLE badge.
 */
export const SAMPLE_SNAPSHOT: { pair: string; price: number; r24: number; r6: number }[] = [
  { pair: "BTCUSDT", price: 46000, r24: 0.021, r6: 0.004 },
  { pair: "ETHUSDT", price: 1440, r24: -0.018, r6: -0.003 },
  { pair: "SOLUSDT", price: 62, r24: 0.031, r6: 0.008 },
  { pair: "XRPUSDT", price: 0.77, r24: 0.009, r6: 0.001 },
  { pair: "ZECUSDT", price: 830, r24: -0.027, r6: -0.006 },
  { pair: "XAUUSD", price: 3795, r24: 0.006, r6: 0.002 },
];

function sampleSignals(): Signal[] {
  const generatedAt = "2026-12-07T00:00:00.000Z";
  return SAMPLE_SNAPSHOT.map((s) => {
    const direction: Direction = s.r24 >= 0 ? "LONG" : "SHORT";
    const strength = Math.min(1, Math.abs(s.r24) / FULL_STRENGTH_MOVE);
    const score = Math.min(10, Math.round(5 + 3 * strength + 2));
    const stopPct = 0.012;
    const risk = s.price * stopPct;
    return {
      id: `${s.pair}-sample`,
      pair: s.pair,
      direction,
      score,
      entry: s.price,
      sl: direction === "LONG" ? s.price - risk : s.price + risk,
      tp1: direction === "LONG" ? s.price + 1.5 * risk : s.price - 1.5 * risk,
      tp2: direction === "LONG" ? s.price + 2.5 * risk : s.price - 2.5 * risk,
      rr: 1.5,
      suggestedRiskPct: SUGGESTED_RISK_PCT,
      suggestedLeverage: SUGGESTED_LEVERAGE,
      r24: s.r24,
      r6: s.r6,
      stopPct,
      sample: true,
      priceSource: "sample snapshot (no live feed)",
      bitgetPrice: null,
      generatedAt,
    };
  }).filter((s) => s.score >= MIN_SCORE);
}

/** Run the engine once over live prices (sample fallback if all fail). */
export async function runSignals(): Promise<SignalRun> {
  const generatedAt = new Date().toISOString();
  const { ok, failed } = await fetchAllMarkets(PAIRS);
  if (ok.length === 0) {
    return { signals: sampleSignals(), sample: true, generatedAt, failed };
  }
  const signals = ok.map(buildSignal).filter((s): s is Signal => s !== null);
  return { signals, sample: false, generatedAt, failed };
}
