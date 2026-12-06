/**
 * Gold macro sentiment — inter-market confirmation for XAUUSD signals
 * (skill: gold-macro-sentiment).
 *
 * Sentiment NEVER triggers an entry on its own: it confirms or vetoes the
 * technical direction, exactly as the skill prescribes:
 * - technical direction must agree with the sentiment sign when the
 *   sentiment is strong (|score| >= 2); a conflicting XAU signal is
 *   suppressed, not published;
 * - when sentiment is neutral (score 0) the XAU zone-score bar rises to 8.
 *
 * Data: Yahoo Finance v8 chart API (free, no key) for the four series the
 * skill's inter-market table uses — DXY (DX-Y.NYB), US 10Y yield (^TNX),
 * VIX (^VIX), S&P 500 (^GSPC). One daily % change per series (last close
 * vs previous close) + the VIX level. If any series is unreachable the
 * whole snapshot is null and XAU falls back to technicals-only with the
 * bar raised to 8 (honest degradation, never an invented number).
 *
 * NOT used here (skill rules, kept): COT CFTC is a weekly, slow signal —
 * it is never a reason for one M5/M15-scale signal; ETF holdings, central
 * bank buying and COMEX delivery are weekly/quarterly context, not
 * intraday inputs, so they stay out of this module.
 */

import { fetchJson } from "./market.js";

export type GoldBias = "BULLISH" | "BEARISH" | "NEUTRAL";

export interface MacroSnapshot {
  dxy: number;
  /** DXY 1-day % change. */
  dxyChgPct: number;
  /** US 10Y yield, percent (e.g. 5.02 = 5.02%). */
  us10y: number;
  /** US 10Y 1-day change in percentage points. */
  us10yChgPp: number;
  vix: number;
  /** S&P 500 1-day % change. */
  spxChgPct: number;
  source: string;
  fetchedAt: string;
}

export interface GoldSentiment {
  /** -3..+4: +1 per bullish factor, -1 per bearish factor. */
  score: number;
  bias: GoldBias;
  factors: string[];
}

/**
 * Pure scorer (skill §2 inter-market table + §7 composite).
 * Unit-tested in test/macro.test.ts.
 */
export function scoreGoldSentiment(m: MacroSnapshot): GoldSentiment {
  const factors: string[] = [];
  let score = 0;

  // DXY up -> gold down (reliability 0.85). Ignore moves under 0.1%.
  if (m.dxyChgPct <= -0.1) {
    score += 1;
    factors.push(`DXY down ${m.dxyChgPct.toFixed(2)}% (bullish gold)`);
  } else if (m.dxyChgPct >= 0.1) {
    score -= 1;
    factors.push(`DXY up +${m.dxyChgPct.toFixed(2)}% (bearish gold)`);
  }

  // US 10Y yield up -> gold down (0.70). Ignore moves under 0.02pp.
  if (m.us10yChgPp <= -0.02) {
    score += 1;
    factors.push(`US10Y down ${m.us10yChgPp.toFixed(2)}pp (bullish gold)`);
  } else if (m.us10yChgPp >= 0.02) {
    score -= 1;
    factors.push(`US10Y up +${m.us10yChgPp.toFixed(2)}pp (bearish gold)`);
  }

  // VIX > 25 = risk-off, gold as haven (0.80); VIX < 15 = risk-on.
  if (m.vix > 25) {
    score += 1;
    factors.push(`VIX ${m.vix.toFixed(1)} > 25 (risk-off, bullish gold)`);
  } else if (m.vix < 15) {
    score -= 1;
    factors.push(`VIX ${m.vix.toFixed(1)} < 15 (risk-on, bearish gold)`);
  }

  // SPX down >= 0.5% = risk-off rotation into gold (0.80). SPX up is NOT
  // scored bearish: liquidity expansion lifts gold too (0.55, ambiguous).
  if (m.spxChgPct <= -0.5) {
    score += 1;
    factors.push(`SPX down ${m.spxChgPct.toFixed(2)}% (risk-off rotation)`);
  }

  const bias: GoldBias = score >= 2 ? "BULLISH" : score <= -2 ? "BEARISH" : "NEUTRAL";
  return { score, bias, factors };
}

const YAHOO_UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

interface YahooChart {
  chart?: {
    result?: {
      timestamp?: number[];
      indicators?: { quote?: { close?: (number | null)[] }[] };
    }[];
    error?: unknown;
  };
}

/** Last two non-null daily closes for one Yahoo symbol, or null. */
async function lastTwoCloses(symbol: string): Promise<[number, number] | null> {
  const url =
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}` +
    `?range=5d&interval=1d`;
  const data = (await fetchJson(url, { retries: 1, userAgent: YAHOO_UA })) as YahooChart;
  const closes = data.chart?.result?.[0]?.indicators?.quote?.[0]?.close ?? [];
  const valid = closes.filter((c): c is number => typeof c === "number" && Number.isFinite(c));
  if (valid.length < 2) return null;
  return [valid[valid.length - 2], valid[valid.length - 1]];
}

/** Fetch the four macro series. Null on any failure (caller degrades). */
export async function fetchMacroSnapshot(): Promise<MacroSnapshot | null> {
  try {
    const [dxy, tnx, vix, spx] = await Promise.all([
      lastTwoCloses("DX-Y.NYB"),
      lastTwoCloses("^TNX"),
      lastTwoCloses("^VIX"),
      lastTwoCloses("^GSPC"),
    ]);
    if (!dxy || !tnx || !vix || !spx) return null;
    return {
      dxy: dxy[1],
      dxyChgPct: ((dxy[1] - dxy[0]) / dxy[0]) * 100,
      us10y: tnx[1],
      us10yChgPp: tnx[1] - tnx[0],
      vix: vix[1],
      spxChgPct: ((spx[1] - spx[0]) / spx[0]) * 100,
      source: "yahoo finance v8 chart (DX-Y.NYB, ^TNX, ^VIX, ^GSPC)",
      fetchedAt: new Date().toISOString(),
    };
  } catch {
    return null;
  }
}
