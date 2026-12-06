/**
 * Market rank — Binance Web3 public rank feeds as a CONFIRMATION layer
 * (skill: crypto-market-rank).
 *
 * Endpoints (free, no key — the skill's own CLI calls them directly):
 * - `token-rank` Trending (rankType 10) on Solana (CT_501), 24h window:
 *   rank position + 24h buy/sell volume split per token.
 * - `smart-money-inflow` on Solana (CT_501), 24h: net smart-money inflow
 *   per token (the skill's `tagType: 2` default).
 *
 * Only SOL and ZEC map cleanly: they are the two tracked pairs whose
 * token lives on Solana. BTC / ETH / XRP have no clean chain mapping in
 * these feeds (wrapped versions would be a different token), so for them
 * the rank is honestly `null` and no adjustment is applied — never
 * invented from a wrong token.
 *
 * Rank is NEVER a trigger: it adjusts the score by +/-1 only.
 * +1 when the token is top-10 trending AND 24h buy volume beats sell
 * volume (hype + flow agree with the direction); -1 when 24h sell volume
 * exceeds buy volume by more than 10% (distribution under the move).
 * If either feed fails, the rank is null and nothing changes.
 */

export interface TokenRankInfo {
  pair: string;
  /** 1-based position in the Solana trending list, null when absent. */
  rank: number | null;
  buyVol24h: number | null;
  sellVol24h: number | null;
  /** Net smart-money inflow USD (24h) from the inflow feed, null if absent. */
  netInflowUsd: number | null;
  source: string;
}

const RANKABLE: { pair: string; symbol: string }[] = [
  { pair: "SOLUSDT", symbol: "SOL" },
  { pair: "ZECUSDT", symbol: "ZEC" },
];

const BINANCE_WEB3_UA = "binance-web3/3.0 (Skill)";

/** Pure rule: rank info -> score delta for a signal of `direction`. */
export function rankScoreDelta(
  info: TokenRankInfo | null,
  direction: "LONG" | "SHORT",
): number {
  if (!info || info.rank === null) return 0;
  const { buyVol24h: buy, sellVol24h: sell } = info;
  if (buy === null || sell === null || buy + sell <= 0) return 0;
  if (info.rank <= 10 && buy > sell && direction === "LONG") return 1;
  if (info.rank <= 10 && sell > buy && direction === "SHORT") return 1;
  // Distribution: sells beat buys by >10% against the signal direction.
  if (direction === "LONG" && sell > buy * 1.1) return -1;
  if (direction === "SHORT" && buy > sell * 1.1) return -1;
  return 0;
}

interface TokenRankRow {
  symbol?: string;
  volume24hBuy?: string;
  volume24hSell?: string;
}

interface InflowRow {
  tokenName?: string;
  inflow?: number;
}

/** Fetch rank info for SOL/ZEC. Best-effort: failures -> null entries. */
export async function fetchTokenRanks(): Promise<Map<string, TokenRankInfo>> {
  const out = new Map<string, TokenRankInfo>();
  for (const { pair, symbol } of RANKABLE) {
    out.set(pair, {
      pair,
      rank: null,
      buyVol24h: null,
      sellVol24h: null,
      netInflowUsd: null,
      source: "binance web3 token-rank + smart-money-inflow (solana, 24h)",
    });
  }
  return fetchTokenRanksPost(out);
}

async function postJson(url: string, body: unknown): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10_000);
  try {
    const res = await fetch(url, {
      method: "POST",
      signal: ctrl.signal,
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        "user-agent": BINANCE_WEB3_UA,
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as unknown;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchTokenRanksPost(
  out: Map<string, TokenRankInfo>,
): Promise<Map<string, TokenRankInfo>> {
  try {
    const rankData = (await postJson(
      "https://web3.binance.com/bapi/defi/v1/public/wallet-direct/buw/wallet/market/token/pulse/unified/rank/list/ai",
      { rankType: 10, chainId: "CT_501", period: 50, sortBy: 70, orderAsc: false, page: 1, size: 20 },
    )) as { data?: { tokens?: TokenRankRow[] } };
    const tokens = rankData.data?.tokens ?? [];
    tokens.forEach((t, i) => {
      for (const { pair, symbol } of RANKABLE) {
        if (t.symbol === symbol) {
          const info = out.get(pair)!;
          info.rank = i + 1;
          info.buyVol24h = t.volume24hBuy ? Number(t.volume24hBuy) : null;
          info.sellVol24h = t.volume24hSell ? Number(t.volume24hSell) : null;
        }
      }
    });
  } catch {
    // Best-effort: rank stays null, no adjustment.
  }
  try {
    const inflowData = (await postJson(
      "https://web3.binance.com/bapi/defi/v1/public/wallet-direct/tracker/wallet/token/inflow/rank/query/ai",
      { chainId: "CT_501", period: "24h", tagType: 2 },
    )) as { data?: InflowRow[] };
    const rows = Array.isArray(inflowData.data) ? inflowData.data : [];
    for (const row of rows) {
      for (const { pair, symbol } of RANKABLE) {
        if (row.tokenName === symbol && typeof row.inflow === "number") {
          out.get(pair)!.netInflowUsd = row.inflow;
        }
      }
    }
  } catch {
    // Best-effort: inflow stays null.
  }
  return out;
}
