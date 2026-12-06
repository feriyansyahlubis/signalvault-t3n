/**
 * Whale flows — DeFiLlama CEX flows as a DIRECTION CONFIRMATION for crypto
 * signals (skill: arkham-whale-flows).
 *
 * Source: `https://api.llama.fi/cexs` — free, no key, no signup. Per CEX it
 * reports `inflows_24h` (USD, last 24h) and `currentTvl`. The endpoint has
 * NO outflow field, so the reading is:
 * - net inflow to exchanges (positive `inflows_24h`) = whales moving coins
 *   IN, preparing to sell -> SELL pressure / do not BUY into it.
 * - net outflow from exchanges (negative `inflows_24h`) = withdrawals to
 *   cold wallets -> accumulation -> BUY bias.
 *
 * Whale flow is NEVER a trigger on its own: it only adjusts the signal
 * score by +/-1 (agreeing flow confirms, opposing flow penalises). A
 * signal still needs a valid momentum setup + score >= 6 + RR >= 1:1.5.
 * If the source is unreachable the bias is NEUTRAL and nothing changes.
 *
 * NOTE on Arkham: the Arkham trial API requires a card ($1,500/mo
 * auto-subscription risk) — the user said SKIP. This module deliberately
 * uses only the free DeFiLlama source, never Arkham's API. X alert
 * sweeping (@ArkhamIntel / @lookonchain / @whale_alert) stays a manual
 * ops step for the signal rooms; it is not wired into this server
 * because X blocks automated reads from this environment (403).
 */

import { fetchJson } from "./market.js";

export type WhaleBias = "BUY" | "SELL" | "NEUTRAL";

export interface WhaleFlow {
  bias: WhaleBias;
  /** 0 = neutral, 1 = moderate, 2 = strong. */
  strength: 0 | 1 | 2;
  /** Binance net flow over 24h in USD (negative = net outflow). */
  binanceInflows24h: number | null;
  binanceTvl: number | null;
  /** inflows_24h / currentTvl, null when unknown. */
  ratio: number | null;
  source: string;
}

/** Pure classifier: net-flow ratio -> bias. Unit-tested in test/whale.test.ts. */
export function classifyWhaleBias(
  inflows24h: number | null,
  tvl: number | null,
): { bias: WhaleBias; strength: 0 | 1 | 2; ratio: number | null } {
  if (
    inflows24h === null ||
    tvl === null ||
    !Number.isFinite(inflows24h) ||
    !Number.isFinite(tvl) ||
    tvl <= 0
  ) {
    return { bias: "NEUTRAL", strength: 0, ratio: null };
  }
  const ratio = inflows24h / tvl;
  if (ratio <= -0.05) return { bias: "BUY", strength: 2, ratio };
  if (ratio <= -0.01) return { bias: "BUY", strength: 1, ratio };
  if (ratio < 0.01) return { bias: "NEUTRAL", strength: 0, ratio };
  if (ratio < 0.05) return { bias: "SELL", strength: 1, ratio };
  return { bias: "SELL", strength: 2, ratio };
}

/** Score delta the whale bias contributes to a signal of `direction`. */
export function whaleScoreDelta(bias: WhaleBias, direction: "LONG" | "SHORT"): number {
  if (bias === "NEUTRAL") return 0;
  const agrees = (bias === "BUY" && direction === "LONG") || (bias === "SELL" && direction === "SHORT");
  return agrees ? 1 : -1;
}

interface CexRow {
  name?: string;
  inflows_24h?: number;
  currentTvl?: number;
}

/** Fetch Binance flows from DeFiLlama. Best-effort: on any failure the
 *  flow is NEUTRAL and the caller proceeds without a whale adjustment. */
export async function fetchWhaleFlow(): Promise<WhaleFlow> {
  const source = "defillama api.llama.fi/cexs";
  try {
    const data = (await fetchJson("https://api.llama.fi/cexs", { retries: 1 })) as {
      cexs?: CexRow[];
    };
    const binance = (data.cexs ?? []).find(
      (c) => typeof c.name === "string" && c.name.toLowerCase() === "binance",
    );
    const inflows = typeof binance?.inflows_24h === "number" ? binance.inflows_24h : null;
    const tvl = typeof binance?.currentTvl === "number" ? binance.currentTvl : null;
    const { bias, strength, ratio } = classifyWhaleBias(inflows, tvl);
    return { bias, strength, binanceInflows24h: inflows, binanceTvl: tvl, ratio, source };
  } catch {
    return {
      bias: "NEUTRAL",
      strength: 0,
      binanceInflows24h: null,
      binanceTvl: null,
      ratio: null,
      source: `${source} (unavailable)`,
    };
  }
}
