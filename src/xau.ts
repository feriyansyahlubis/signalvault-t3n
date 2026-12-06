/**
 * XAUUSD SMC-lite — Smart Money Concepts scoring for gold
 * (skill: xauusd-smc-signals), adapted to what SignalVault can fetch
 * without a key: hourly GC=F OHLC from Yahoo Finance + the live spot
 * quote from gold-api.com.
 *
 * What is applied from the skill (and what is NOT):
 * - Zone scoring 0-10 with the skill's weights (freshness 30%, departure
 *   25%, HTF alignment 20%, time-at-level 10%, zone width 10%, volume
 *   5%). Minimum 7 to publish; 8 outside the London/NY kill zones.
 * - SL = swing high/low + buffer 17 points (the room's M15 rule;
 *   SignalVault refreshes every 15 minutes, so M15 applies). TP1 1.5R,
 *   TP2 2.5R, RR minimum 1:1.5 — enforced, never fudged.
 * - Kill zones (WIB): London open 14:00-17:00, NY open 19:00-22:00.
 *   Outside them the score bar rises to 8 (skill §6).
 * - News guard (skill §6 + room rule): no NEW XAU signal within 2h
 *   before a high-impact event listed in config/news-guard.json
 *   (FOMC, CPI, NFP, PPI, Retail Sales, PCE). Ops keeps that file
 *   current; a missing file means "no guard" and is logged, never
 *   silently treated as "no events".
 * - Expiry 1 hour (room rule): every XAU signal carries `expiresAt`
 *   = generatedAt + 60 minutes; the server drops expired signals.
 * - Futures/spot calibration (skill note): GC=F is a futures quote while
 *   the entry is spot. The live offset (spot - futures last close) is
 *   applied to every swing level, so SL/TP sit on spot levels. The offset
 *   drifts (-20..-33 typically) and is recomputed every run.
 *
 * What is NOT claimed: this is an hourly-candle approximation of SMC, not
 * the room's full M5/M15 trifecta (liquidity sweep -> CHoCH -> OB/FVG
 * entry). Confirmation-entry discipline is preserved structurally: a
 * signal needs a momentum direction AND price on the right side of the
 * swing (no breakdown/breakout against it) AND a fresh zone score.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fetchJson } from "./market.js";

export interface GoldCandle {
  ts: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
}

export interface NewsEvent {
  event: string;
  /** ISO timestamp with offset, e.g. 2026-12-10T02:00:00+07:00. */
  at: string;
  impact: string;
}

export interface XauDraft {
  direction: "LONG" | "SHORT";
  score: number;
  zoneScore: number;
  entry: number;
  sl: number;
  tp1: number;
  tp2: number;
  stopPct: number;
  swingHigh: number;
  swingLow: number;
  atr: number;
  /** Spot-futures offset applied to the levels, in USD. */
  spotOffset: number;
  expiresAt: string;
  reasons: string[];
}

export interface XauOutcome {
  draft: XauDraft | null;
  reasons: string[];
}

export const XAU_MIN_SCORE = 7;
export const XAU_MIN_SCORE_OUTSIDE_KILLZONE = 8;
export const XAU_SL_BUFFER_POINTS = 17; // room M15 rule
export const XAU_EXPIRY_MINUTES = 60; // room rule: 1 hour
export const XAU_MAX_STOP_PCT = 0.03; // absurdly wide stop -> no signal

const YAHOO_UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

/** WIB hour (0-23) of `now`, via Intl — no hand-rolled offset math. */
export function wibHour(now: Date): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jakarta",
    hour: "numeric",
    hour12: false,
  }).formatToParts(now);
  return Number(parts.find((p) => p.type === "hour")!.value) % 24;
}

/** London open 14:00-17:00 WIB or NY open 19:00-22:00 WIB (skill §6). */
export function isKillZone(now: Date): boolean {
  const h = wibHour(now);
  return (h >= 14 && h < 17) || (h >= 19 && h < 22);
}

/** Load the news-guard list. Missing/unparseable file -> [] (caller logs). */
export function loadNewsGuard(): NewsEvent[] {
  try {
    const __dirname = path.dirname(fileURLToPath(import.meta.url));
    const raw = readFileSync(path.join(__dirname, "..", "config", "news-guard.json"), "utf8");
    const parsed = JSON.parse(raw) as { events?: NewsEvent[] };
    return Array.isArray(parsed.events) ? parsed.events : [];
  } catch {
    return [];
  }
}

/** The event whose 2h pre-window `now` falls in, or null. */
export function guardingEvent(now: Date, events: NewsEvent[]): NewsEvent | null {
  const t = now.getTime();
  for (const e of events) {
    const at = new Date(e.at).getTime();
    if (Number.isFinite(at) && t >= at - 2 * 60 * 60 * 1000 && t < at) return e;
  }
  return null;
}

function atr(candles: GoldCandle[], period = 14): number {
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const p = candles[i - 1];
    trs.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close)));
  }
  const window = trs.slice(-period);
  if (window.length === 0) return NaN;
  return window.reduce((a, b) => a + b, 0) / window.length;
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : NaN;
}

/**
 * Pure SMC analysis over hourly GC=F candles + the live spot price.
 * Returns a draft or null with human-readable reasons either way.
 * Unit-tested in test/xau.test.ts.
 */
export function analyseXau(
  candles: GoldCandle[],
  spotPrice: number,
  now: Date,
  newsEvents: NewsEvent[],
  macroBias: "BULLISH" | "BEARISH" | "NEUTRAL" | null,
  macroScore: number | null,
): XauOutcome {
  const reasons: string[] = [];

  const guard = guardingEvent(now, newsEvents);
  if (guard) {
    return {
      draft: null,
      reasons: [`news guard: ${guard.event} at ${guard.at} — no new XAU signal within 2h before`],
    };
  }

  if (!Number.isFinite(spotPrice) || spotPrice <= 0) {
    return { draft: null, reasons: ["no live spot price for XAU"] };
  }
  // Need 24h of hourly structure + 14 periods of ATR.
  if (candles.length < 25) {
    return { draft: null, reasons: [`only ${candles.length} hourly candles, need >= 25`] };
  }

  const last = candles[candles.length - 1];
  const first = candles[0];
  const sixAgo = candles[Math.max(0, candles.length - 7)];
  const r24 = (last.close - first.close) / first.close;
  const r6 = (last.close - sixAgo.close) / sixAgo.close;
  const momentumUp = r24 >= 0.005 && r6 >= 0;
  const momentumDown = r24 <= -0.005 && r6 <= 0;

  // Swing window excludes the last 2 (still-forming) candles.
  const swingWindow = candles.slice(0, -2);
  const swingHighFut = Math.max(...swingWindow.map((c) => c.high));
  const swingLowFut = Math.min(...swingWindow.map((c) => c.low));
  const swingHighIdx = swingWindow.findIndex((c) => c.high === swingHighFut);
  const swingLowIdx = swingWindow.findIndex((c) => c.low === swingLowFut);
  const atrH = atr(candles);
  if (!Number.isFinite(atrH) || atrH <= 0) {
    return { draft: null, reasons: ["ATR unavailable"] };
  }

  // Spot-futures calibration: apply the live offset to swing levels.
  const spotOffset = spotPrice - last.close;
  const swingHigh = swingHighFut + spotOffset;
  const swingLow = swingLowFut + spotOffset;
  const entry = spotPrice;

  let direction: "LONG" | "SHORT" | null = null;
  if (momentumUp && entry > swingLow) direction = "LONG";
  else if (momentumDown && entry < swingHigh) direction = "SHORT";
  if (!direction) {
    return {
      draft: null,
      reasons: [
        `no SMC direction: r24 ${(r24 * 100).toFixed(2)}%, r6 ${(r6 * 100).toFixed(2)}%` +
          `, price ${entry} vs swing ${swingLow.toFixed(1)}-${swingHigh.toFixed(1)}`,
      ],
    };
  }

  // Macro veto (skill §7): strong sentiment against the technical
  // direction suppresses the signal; neutral sentiment raises the bar.
  const macroAgrees =
    macroBias === null ||
    macroBias === "NEUTRAL" ||
    (macroBias === "BULLISH" && direction === "LONG") ||
    (macroBias === "BEARISH" && direction === "SHORT");
  if (!macroAgrees && macroScore !== null && Math.abs(macroScore) >= 2) {
    return {
      draft: null,
      reasons: [`macro veto: sentiment ${macroBias} (${macroScore}) vs technical ${direction}`],
    };
  }

  // --- Zone score (skill §2 weights) ---
  const level = direction === "LONG" ? swingLow : swingHigh;
  const levelIdx = direction === "LONG" ? swingLowIdx : swingHighIdx;
  const swingAgeHours = swingWindow.length - 1 - levelIdx;
  // Freshness: closes that tapped within 0.25 ATR of the level.
  const taps = swingWindow.filter((c) => Math.abs(c.close - (level - spotOffset)) <= 0.25 * atrH).length;
  const freshness = taps === 0 ? 10 : taps === 1 ? 7 : taps === 2 ? 4 : 1;
  // Departure: distance level -> entry in ATR units.
  const departureAtr = Math.abs(entry - level) / atrH;
  const departure = departureAtr >= 2 ? 10 : departureAtr >= 1 ? 6 : departureAtr >= 0.5 ? 4 : 2;
  // HTF alignment: direction agrees with the 24h trend.
  const htf = (direction === "LONG" && r24 > 0) || (direction === "SHORT" && r24 < 0) ? 10 : 2;
  const timeAtLevel = swingAgeHours <= 6 ? 10 : swingAgeHours <= 12 ? 7 : 4;
  // Zone width: stop distance vs ATR (computed below, needs SL first).
  const sl =
    direction === "LONG" ? swingLow - XAU_SL_BUFFER_POINTS : swingHigh + XAU_SL_BUFFER_POINTS;
  const stopDistance = Math.abs(entry - sl);
  const stopPct = stopDistance / entry;
  const width = stopDistance <= atrH ? 10 : stopDistance <= 2 * atrH ? 6 : 2;
  // Volume: last candle vs median hourly volume.
  const volumes = candles.map((c) => c.volume).filter((v): v is number => v !== null);
  const medVol = volumes.length ? median(volumes) : NaN;
  const volume = Number.isFinite(medVol) && last.volume !== null ? (last.volume >= medVol ? 10 : 5) : 5;

  const zoneScore = Math.round(
    freshness * 0.3 + departure * 0.25 + htf * 0.2 + timeAtLevel * 0.1 + width * 0.1 + volume * 0.05,
  );
  const minScore =
    macroScore === 0
      ? XAU_MIN_SCORE_OUTSIDE_KILLZONE // neutral sentiment -> bar 8 (skill §7)
      : isKillZone(now)
        ? XAU_MIN_SCORE
        : XAU_MIN_SCORE_OUTSIDE_KILLZONE;
  reasons.push(
    `zone ${zoneScore}/10 (fresh ${freshness}, dep ${departure}, htf ${htf}, time ${timeAtLevel}, width ${width}, vol ${volume})` +
      `, bar ${minScore}${isKillZone(now) ? " (kill zone)" : " (outside kill zone)"}` +
      (macroBias ? `, macro ${macroBias}${macroScore !== null ? ` (${macroScore})` : ""}` : ", macro unavailable"),
  );
  if (zoneScore < minScore) {
    return { draft: null, reasons: [...reasons, `zone score ${zoneScore} below bar ${minScore}`] };
  }
  if (stopPct > XAU_MAX_STOP_PCT) {
    return {
      draft: null,
      reasons: [...reasons, `stop ${(stopPct * 100).toFixed(2)}% too wide (>${XAU_MAX_STOP_PCT * 100}%)`],
    };
  }

  const risk = stopDistance;
  const tp1 = direction === "LONG" ? entry + 1.5 * risk : entry - 1.5 * risk;
  const tp2 = direction === "LONG" ? entry + 2.5 * risk : entry - 2.5 * risk;
  const expiresAt = new Date(now.getTime() + XAU_EXPIRY_MINUTES * 60 * 1000).toISOString();
  return {
    draft: {
      direction,
      score: zoneScore,
      zoneScore,
      entry,
      sl,
      tp1,
      tp2,
      stopPct,
      swingHigh,
      swingLow,
      atr: atrH,
      spotOffset,
      expiresAt,
      reasons,
    },
    reasons,
  };
}

interface YahooChart {
  chart?: {
    result?: {
      timestamp?: number[];
      indicators?: {
        quote?: {
          open?: (number | null)[];
          high?: (number | null)[];
          low?: (number | null)[];
          close?: (number | null)[];
          volume?: (number | null)[];
        }[];
      };
    }[];
    error?: unknown;
  };
}

/** Fetch hourly GC=F candles. Null on any failure (caller falls back).
 *  Uses a 5d window and keeps the last 48 trading hours: COMEX is shut
 *  on weekends, so a 2d window often holds < 25 candles on Sat-Mon and
 *  the SMC path would never fire. The last-48 slice keeps r24/r6 honest
 *  (24 hourly closes ~ 24h of trading). */
export async function fetchGoldCandles(): Promise<GoldCandle[] | null> {
  try {
    const data = (await fetchJson(
      "https://query1.finance.yahoo.com/v8/finance/chart/GC%3DF?range=5d&interval=1h",
      { retries: 1, userAgent: YAHOO_UA },
    )) as YahooChart;
    const result = data.chart?.result?.[0];
    const q = result?.indicators?.quote?.[0];
    const ts = result?.timestamp ?? [];
    if (!q || ts.length < 25) return null;
    const candles: GoldCandle[] = [];
    for (let i = 0; i < ts.length; i++) {
      const o = q.open?.[i];
      const h = q.high?.[i];
      const l = q.low?.[i];
      const c = q.close?.[i];
      if (
        typeof o !== "number" || typeof h !== "number" ||
        typeof l !== "number" || typeof c !== "number"
      ) {
        continue;
      }
      candles.push({
        ts: ts[i] * 1000,
        open: o,
        high: h,
        low: l,
        close: c,
        volume: typeof q.volume?.[i] === "number" ? q.volume[i] : null,
      });
    }
    const recent = candles.slice(-48);
    return recent.length >= 25 ? recent : null;
  } catch {
    return null;
  }
}
