/**
 * Market data — public, free, no-key sources.
 *
 * Primary: CoinGecko public API (spot price + 24h hourly chart).
 * Cross-check: Bitget USDT-FUTURES ticker (the price the user would
 * actually trade on) and gold-api.com for XAU.
 *
 * NOTHING here is invented: every price carries its source and fetch time.
 * If all live sources fail for a pair, the engine falls back to a
 * clearly-labelled SAMPLE snapshot (see signals.ts) so the dashboard still
 * renders — sample data is never presented as live.
 */

import type { PairDef } from "./config.js";

export interface PricePoint {
  ts: number; // ms epoch
  price: number;
}

export interface PairMarket {
  pair: string;
  /** Last price from the primary source. */
  price: number;
  /** Where `price` came from, e.g. "coingecko" / "gold-api". */
  priceSource: string;
  /** Hourly closes over the last 24h, oldest first. */
  closes: PricePoint[];
  /** Bitget futures last price, when available (cross-check). */
  bitgetPrice: number | null;
  fetchedAt: string; // ISO timestamp
}

/**
 * Per-request fetch timeout. 10s (was 12s): the signal refresh fetches
 * all pairs in parallel with one retry, so its worst case is ~2x10s+0.8s
 * ≈ 21s — inside Netlify's 26s proxy rewrite timeout (same tightening
 * the CMC build made in commit 734bc14). Individual pairs that time out
 * are reported in `failed`, never invented.
 */
const FETCH_TIMEOUT_MS = 10_000;

export interface FetchJsonOptions {
  retries?: number;
  /** Some hosts (Yahoo Finance) reject the default Node UA. */
  userAgent?: string;
}

/** Small shared GET-JSON helper: timeout + one retry, honest errors. */
export async function fetchJson(
  url: string,
  opts: FetchJsonOptions | number = {},
): Promise<unknown> {
  const retries = typeof opts === "number" ? opts : (opts.retries ?? 1);
  const userAgent =
    (typeof opts === "object" ? opts.userAgent : undefined) ??
    "signalvault-t3n/0.1";
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
      try {
        const res = await fetch(url, {
          signal: ctrl.signal,
          headers: { accept: "application/json", "user-agent": userAgent },
        });
        if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
        return (await res.json()) as unknown;
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      lastErr = err;
      if (attempt < retries) await new Promise((r) => setTimeout(r, 800));
    }
  }
  throw lastErr;
}

async function coingeckoChart(coingeckoId: string): Promise<PricePoint[]> {
  const url =
    `https://api.coingecko.com/api/v3/coins/${coingeckoId}` +
    `/market_chart?vs_currency=usd&days=1&interval=hourly`;
  const data = (await fetchJson(url)) as { prices?: [number, number][] };
  if (!Array.isArray(data.prices) || data.prices.length < 6) {
    throw new Error(`coingecko: too few chart points for ${coingeckoId}`);
  }
  return data.prices.map(([ts, price]) => ({ ts, price }));
}

async function bitgetTicker(symbol: string): Promise<number | null> {
  if (!symbol) return null;
  try {
    const url =
      `https://api.bitget.com/api/v2/mix/market/ticker` +
      `?symbol=${symbol}&productType=USDT-FUTURES`;
    const data = (await fetchJson(url, 0)) as {
      data?: [{ lastPr?: string }];
    };
    const last = data?.data?.[0]?.lastPr;
    return last ? Number(last) : null;
  } catch {
    return null; // cross-check is best-effort; never blocks the signal
  }
}

async function goldApiPrice(): Promise<number> {
  const data = (await fetchJson("https://api.gold-api.com/price/XAU", 0)) as {
    price?: number;
  };
  if (typeof data.price !== "number" || !Number.isFinite(data.price)) {
    throw new Error("gold-api: no price");
  }
  return data.price;
}

/** Fetch one pair's market data from the live public sources. */
export async function fetchPairMarket(def: PairDef): Promise<PairMarket> {
  const fetchedAt = new Date().toISOString();
  const closes = await coingeckoChart(def.coingeckoId);
  const lastClose = closes[closes.length - 1].price;

  let price = lastClose;
  let priceSource = "coingecko";
  if (def.pair === "XAUUSD") {
    // Quote gold from gold-api.com; keep the XAUT chart for momentum.
    try {
      price = await goldApiPrice();
      priceSource = "gold-api";
    } catch {
      // Fall back to the XAUT close; the source label stays honest.
      priceSource = "coingecko (XAUT proxy)";
    }
  }

  const bitgetPrice = await bitgetTicker(def.bitgetSymbol);
  return { pair: def.pair, price, priceSource, closes, bitgetPrice, fetchedAt };
}

/** Fetch all pairs; pairs that fail are returned as errors, not invented. */
export async function fetchAllMarkets(
  defs: PairDef[],
): Promise<{ ok: PairMarket[]; failed: { pair: string; error: string }[] }> {
  const results = await Promise.allSettled(defs.map((d) => fetchPairMarket(d)));
  const ok: PairMarket[] = [];
  const failed: { pair: string; error: string }[] = [];
  results.forEach((r, i) => {
    if (r.status === "fulfilled") ok.push(r.value);
    else failed.push({ pair: defs[i].pair, error: String(r.reason?.message || r.reason) });
  });
  return { ok, failed };
}
