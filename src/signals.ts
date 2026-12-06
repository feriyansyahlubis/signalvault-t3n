/**
 * Signal engine — documented momentum heuristic PLUS the skill layers.
 *
 * Base method (full write-up in docs/SIGNAL-METHOD.md):
 * - 24h return `r24` and 6h return `r6` from hourly closes.
 * - Direction LONG when r24 >= +0.5% and r6 >= 0; SHORT when r24 <= -0.5%
 *   and r6 <= 0; otherwise NEUTRAL (no signal is published).
 * - Score 0–10: 5 base + up to 3 for |r24| (full at a 4% move) + 2 when
 *   the 6h move agrees with the 24h move. Only score >= 6 is published.
 * - Risk: the stop distance is HALF the 24h close range (a transparent
 *   volatility proxy, labelled as such). TP1 = 1.5R, TP2 = 2.5R.
 * - Every published signal proposes 1% account risk at 3x leverage
 *   (ZEC: 0.5% — small alt, one whale moves it; see whale skill);
 *   whether it is shown as APPROVED depends on the user's sealed risk
 *   profile (TEE `check` in live mode, local mirror in demo mode).
 *
 * Skill layers (each is a CONFIRMATION only, never a trigger; each fails
 * safe to "no adjustment" when its source is unreachable):
 * - Whale flows (arkham-whale-flows): Binance 24h net CEX flow from
 *   DeFiLlama. Agreeing flow +1 score, opposing flow -1.
 * - Market rank (crypto-market-rank): Binance Web3 trending + smart-money
 *   inflow for SOL/ZEC (the two pairs with a clean Solana mapping).
 *   Top-10 trending with buy> sell confirms (+1); distribution -1.
 * - XAUUSD (xauusd-smc-signals + gold-macro-sentiment): the momentum
 *   path is replaced by SMC-lite over hourly GC=F candles — zone score
 *   (skill weights), SL = swing +/- 17 points (room M15 rule), kill-zone
 *   bar 8 outside London/NY, 2h news guard, 1h expiry — and a macro
 *   sentiment veto (DXY / US10Y / VIX / SPX). If GC=F is unreachable the
 *   XAU pair falls back to the plain momentum path, labelled as such.
 *
 * This is a heuristic, not a prediction: it has no backtested accuracy
 * claim, no win-rate promise, and it never executes trades. The dashboard
 * carries that disclaimer on every signal card.
 */

import { PAIRS } from "./config.js";
import { fetchAllMarkets, type PairMarket } from "./market.js";
import { fetchWhaleFlow, whaleScoreDelta, type WhaleFlow } from "./whale.js";
import { fetchMacroSnapshot, scoreGoldSentiment, type MacroSnapshot } from "./macro.js";
import { fetchTokenRanks, rankScoreDelta, type TokenRankInfo } from "./rank.js";
import {
  analyseXau,
  fetchGoldCandles,
  loadNewsGuard,
  type GoldCandle,
} from "./xau.js";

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
  /** Why this signal was published / adjusted (skill layers, auditable). */
  reasons: string[];
  /** Whale-flow bias at generation time (crypto pairs). */
  whaleBias?: WhaleBias;
  /** Solana trending rank (SOL/ZEC only; null when unmapped/unavailable). */
  rankPosition?: number | null;
  /** SMC zone score (XAUUSD only). */
  zoneScore?: number;
  /** XAUUSD only: the signal expires 1h after generation (room rule). */
  expiresAt?: string;
  /** Gold macro sentiment at generation time (XAUUSD only). */
  macroBias?: string;
}

export interface SignalRun {
  signals: Signal[];
  sample: boolean;
  generatedAt: string;
  failed: { pair: string; error: string }[];
  /** Pairs suppressed by a skill gate (news guard, macro veto, ...). */
  suppressed: { pair: string; reason: string }[];
  whale: WhaleFlow;
  macro: MacroSnapshot | null;
  /** Latest live price per fetched pair (powers /api/history outcomes). */
  prices: { pair: string; price: number }[];
}

const MIN_MOVE = 0.005; // 0.5% — minimum 24h move to call a direction
const FULL_STRENGTH_MOVE = 0.04; // 4% 24h move = full strength
const MIN_SCORE = 6;
export const SUGGESTED_RISK_PCT = 1.0;
export const SUGGESTED_LEVERAGE = 3;
/** ZEC is a small alt: one whale moves it (whale skill §3) -> half size. */
export const SUGGESTED_RISK_PCT_BY_PAIR: Record<string, number> = {
  ZECUSDT: 0.5,
};
export const XAU_SUGGESTED_LEVERAGE = 2; // gold: lower vol + room small-lot discipline

type WhaleBias = WhaleFlow["bias"];

export interface ScoreAdjustment {
  label: string;
  delta: number;
}

/**
 * Pure score combiner: base + adjustments, clamped 0-10, with an audit
 * trail of which adjustments applied. Unit-tested in test/signals.test.ts.
 */
export function applyScoreAdjustments(
  base: number,
  adjustments: ScoreAdjustment[],
): { score: number; applied: string[] } {
  let score = base;
  const applied: string[] = [];
  for (const a of adjustments) {
    if (a.delta === 0) continue;
    score += a.delta;
    applied.push(`${a.label} ${a.delta > 0 ? "+" : ""}${a.delta}`);
  }
  return { score: Math.max(0, Math.min(10, Math.round(score))), applied };
}

function momentumDirection(
  closes: { price: number }[],
): { direction: Direction | null; r24: number; r6: number } {
  const first = closes[0].price;
  const last = closes[closes.length - 1].price;
  const sixHoursAgo = closes[Math.max(0, closes.length - 7)].price;
  const r24 = (last - first) / first;
  const r6 = (last - sixHoursAgo) / sixHoursAgo;
  let direction: Direction | null = null;
  if (r24 >= MIN_MOVE && r6 >= 0) direction = "LONG";
  else if (r24 <= -MIN_MOVE && r6 <= 0) direction = "SHORT";
  return { direction, r24, r6 };
}

function momentumScore(r24: number, r6: number): number {
  const strength = Math.min(1, Math.abs(r24) / FULL_STRENGTH_MOVE);
  const agreement = Math.sign(r6) === Math.sign(r24) ? 2 : 0;
  return Math.min(10, Math.round(5 + 3 * strength + agreement));
}

function levelsFor(
  entry: number,
  direction: Direction,
  stopPct: number,
): { sl: number; tp1: number; tp2: number } {
  const risk = entry * stopPct;
  return {
    sl: direction === "LONG" ? entry - risk : entry + risk,
    tp1: direction === "LONG" ? entry + 1.5 * risk : entry - 1.5 * risk,
    tp2: direction === "LONG" ? entry + 2.5 * risk : entry - 2.5 * risk,
  };
}

function buildCryptoSignal(
  m: PairMarket,
  whale: WhaleFlow,
  ranks: Map<string, TokenRankInfo>,
): Signal | null {
  const { direction, r24, r6 } = momentumDirection(m.closes);
  if (!direction) return null;

  const base = momentumScore(r24, r6);
  const rankInfo = ranks.get(m.pair) ?? null;
  const { score, applied } = applyScoreAdjustments(base, [
    { label: `whale ${whale.bias}`, delta: whaleScoreDelta(whale.bias, direction) },
    { label: "rank", delta: rankScoreDelta(rankInfo, direction) },
  ]);
  if (score < MIN_SCORE) return null;

  const hi = Math.max(...m.closes.map((c) => c.price));
  const lo = Math.min(...m.closes.map((c) => c.price));
  const rangePct = (hi - lo) / m.price;
  const stopPct = 0.5 * rangePct; // half the 24h close range
  const entry = m.price;
  const { sl, tp1, tp2 } = levelsFor(entry, direction, stopPct);

  const reasons = [`momentum base ${base}/10`];
  if (applied.length) reasons.push(`confirmations: ${applied.join(", ")}`);
  if (rankInfo?.rank !== null && rankInfo?.rank !== undefined) {
    reasons.push(`solana trending #${rankInfo.rank} (24h)`);
  }
  if (whale.bias !== "NEUTRAL") {
    reasons.push(
      `whale flow ${whale.bias} (binance 24h net ${((whale.ratio ?? 0) * 100).toFixed(1)}% of TVL)`,
    );
  }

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
    suggestedRiskPct: SUGGESTED_RISK_PCT_BY_PAIR[m.pair] ?? SUGGESTED_RISK_PCT,
    suggestedLeverage: SUGGESTED_LEVERAGE,
    r24,
    r6,
    stopPct,
    sample: false,
    priceSource: m.priceSource,
    bitgetPrice: m.bitgetPrice,
    generatedAt: m.fetchedAt,
    reasons,
    whaleBias: whale.bias,
    rankPosition: rankInfo?.rank ?? null,
  };
}

function buildXauSignal(
  m: PairMarket,
  candles: GoldCandle[] | null,
  macro: MacroSnapshot | null,
  now: Date,
  newsGuard: { event: string; at: string; impact: string }[],
): { signal: Signal | null; suppressed: string | null } {
  const sentiment = macro ? scoreGoldSentiment(macro) : null;
  const { direction: momDirection, r24, r6 } = momentumDirection(m.closes);

  if (candles) {
    const { draft, reasons } = analyseXau(
      candles,
      m.price,
      now,
      newsGuard,
      sentiment?.bias ?? null,
      sentiment?.score ?? null,
    );
    if (!draft) return { signal: null, suppressed: reasons.join("; ") };
    const { sl, tp1, tp2 } = { sl: draft.sl, tp1: draft.tp1, tp2: draft.tp2 };
    return {
      signal: {
        id: `${m.pair}-${new Date(m.fetchedAt).toISOString().slice(0, 13)}`,
        pair: m.pair,
        direction: draft.direction,
        score: draft.score,
        zoneScore: draft.zoneScore,
        entry: draft.entry,
        sl,
        tp1,
        tp2,
        rr: 1.5,
        suggestedRiskPct: SUGGESTED_RISK_PCT,
        suggestedLeverage: XAU_SUGGESTED_LEVERAGE,
        r24,
        r6,
        stopPct: draft.stopPct,
        sample: false,
        priceSource: `${m.priceSource} + GC=F hourly (yahoo)`,
        bitgetPrice: m.bitgetPrice,
        generatedAt: m.fetchedAt,
        expiresAt: draft.expiresAt,
        macroBias: sentiment ? `${sentiment.bias} (${sentiment.score})` : "unavailable",
        reasons: [...draft.reasons, `SL = swing ${draft.direction === "LONG" ? "low" : "high"} -/+ 17 pts (room M15 rule)`],
      },
      suppressed: null,
    };
  }

  // GC=F unreachable: fall back to the plain momentum path, labelled.
  if (!momDirection) return { signal: null, suppressed: "momentum NEUTRAL (SMC candles unavailable)" };
  const base = momentumScore(r24, r6);
  const minScore = sentiment && sentiment.score === 0 ? 8 : MIN_SCORE;
  if (base < minScore) {
    return { signal: null, suppressed: `momentum score ${base} below bar ${minScore} (SMC candles unavailable)` };
  }
  if (
    sentiment &&
    Math.abs(sentiment.score) >= 2 &&
    ((sentiment.bias === "BULLISH" && momDirection === "SHORT") ||
      (sentiment.bias === "BEARISH" && momDirection === "LONG"))
  ) {
    return { signal: null, suppressed: `macro veto: sentiment ${sentiment.bias} (${sentiment.score}) vs ${momDirection}` };
  }
  const hi = Math.max(...m.closes.map((c) => c.price));
  const lo = Math.min(...m.closes.map((c) => c.price));
  const stopPct = 0.5 * ((hi - lo) / m.price);
  const { sl, tp1, tp2 } = levelsFor(m.price, momDirection, stopPct);
  return {
    signal: {
      id: `${m.pair}-${new Date(m.fetchedAt).toISOString().slice(0, 13)}`,
      pair: m.pair,
      direction: momDirection,
      score: base,
      entry: m.price,
      sl,
      tp1,
      tp2,
      rr: 1.5,
      suggestedRiskPct: SUGGESTED_RISK_PCT,
      suggestedLeverage: XAU_SUGGESTED_LEVERAGE,
      r24,
      r6,
      stopPct,
      sample: false,
      priceSource: `${m.priceSource} (SMC candles unavailable — momentum fallback)`,
      bitgetPrice: m.bitgetPrice,
      generatedAt: m.fetchedAt,
      expiresAt: new Date(now.getTime() + 60 * 60 * 1000).toISOString(),
      macroBias: sentiment ? `${sentiment.bias} (${sentiment.score})` : "unavailable",
      reasons: [`momentum base ${base}/10 (SMC candles unavailable — fallback, not SMC-scored)`],
    },
    suppressed: null,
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
  return SAMPLE_SNAPSHOT.map((s): Signal => {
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
      suggestedRiskPct: SUGGESTED_RISK_PCT_BY_PAIR[s.pair] ?? SUGGESTED_RISK_PCT,
      suggestedLeverage: s.pair === "XAUUSD" ? XAU_SUGGESTED_LEVERAGE : SUGGESTED_LEVERAGE,
      r24: s.r24,
      r6: s.r6,
      stopPct,
      sample: true,
      priceSource: "sample snapshot (no live feed)",
      bitgetPrice: null,
      generatedAt,
      reasons: ["sample snapshot — no live feed, no skill layers applied"],
      whaleBias: "NEUTRAL",
      rankPosition: null,
    };
  }).filter((s) => s.score >= MIN_SCORE);
}

/** Run the engine once over live prices (sample fallback if all fail). */
export async function runSignals(now = new Date()): Promise<SignalRun> {
  const generatedAt = now.toISOString();
  const newsGuard = loadNewsGuard();

  const [markets, whale, macro, ranks, goldCandles] = await Promise.all([
    fetchAllMarkets(PAIRS),
    fetchWhaleFlow(),
    fetchMacroSnapshot(),
    fetchTokenRanks(),
    fetchGoldCandles(),
  ]);
  const { ok, failed } = markets;

  if (ok.length === 0) {
    return {
      signals: sampleSignals(),
      sample: true,
      generatedAt,
      failed,
      suppressed: [],
      whale,
      macro,
      prices: SAMPLE_SNAPSHOT.map((s) => ({ pair: s.pair, price: s.price })),
    };
  }

  const signals: Signal[] = [];
  const suppressed: { pair: string; reason: string }[] = [];
  for (const m of ok) {
    if (m.pair === "XAUUSD") {
      const { signal, suppressed: reason } = buildXauSignal(m, goldCandles, macro, now, newsGuard);
      if (signal) signals.push(signal);
      else if (reason) suppressed.push({ pair: m.pair, reason });
      continue;
    }
    const s = buildCryptoSignal(m, whale, ranks);
    if (s) signals.push(s);
  }
  return {
    signals,
    sample: false,
    generatedAt,
    failed,
    suppressed,
    whale,
    macro,
    prices: ok.map((m) => ({ pair: m.pair, price: m.price })),
  };
}
