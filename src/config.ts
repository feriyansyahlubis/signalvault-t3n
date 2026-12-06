/**
 * SignalVault configuration — environment, pairs, demo risk profiles.
 *
 * Secrets are NEVER hardcoded: every credential comes from the environment
 * (see .env.example). Without T3N credentials the server runs in LOCAL
 * (dry-run) mode: signals are still computed from live public prices, but
 * risk checks run against a built-in demo profile in-process and are
 * labelled as such — no TEE call is made, no real user profile exists.
 */

export type T3nEnv = "testnet" | "production";

export interface AppConfig {
  mode: "live" | "local";
  t3nApiKey: string | undefined;
  t3nEnv: T3nEnv;
  orgDid: string | undefined;
  agentDid: string | undefined;
  agentApiKey: string | undefined;
  contractName: string | undefined; // canonical, e.g. z:<tid>:risk-vault
  contractVersion: string;
  port: number;
}

export function loadConfig(): AppConfig {
  const t3nApiKey = process.env.T3N_API_KEY || undefined;
  const envRaw = (process.env.T3N_ENV || "testnet").toLowerCase();
  const t3nEnv: T3nEnv = envRaw === "production" ? "production" : "testnet";
  return {
    mode: t3nApiKey ? "live" : "local",
    t3nApiKey,
    t3nEnv,
    orgDid: process.env.ORG_DID || undefined,
    agentDid: process.env.AGENT_DID || undefined,
    agentApiKey: process.env.AGENT_API_KEY || undefined,
    contractName: process.env.SIGNALVAULT_CONTRACT || undefined,
    contractVersion: process.env.SIGNALVAULT_CONTRACT_VERSION || "0.1.0",
    port: Number(process.env.PORT || 3000),
  };
}

/** A trading pair tracked by the signal engine. */
export interface PairDef {
  /** Display pair, e.g. BTCUSDT. */
  pair: string;
  /** CoinGecko coin id used for spot price + 24h chart. */
  coingeckoId: string;
  /** Bitget futures symbol used to cross-check the price. */
  bitgetSymbol: string;
  /** Decimals shown in the dashboard. */
  decimals: number;
}

export const PAIRS: PairDef[] = [
  { pair: "BTCUSDT", coingeckoId: "bitcoin", bitgetSymbol: "BTCUSDT", decimals: 0 },
  { pair: "ETHUSDT", coingeckoId: "ethereum", bitgetSymbol: "ETHUSDT", decimals: 1 },
  { pair: "SOLUSDT", coingeckoId: "solana", bitgetSymbol: "SOLUSDT", decimals: 2 },
  { pair: "XRPUSDT", coingeckoId: "ripple", bitgetSymbol: "XRPUSDT", decimals: 4 },
  { pair: "ZECUSDT", coingeckoId: "zcash", bitgetSymbol: "ZECUSDT", decimals: 1 },
  // Gold: CoinGecko has no free XAU feed, so the chart comes from Tether
  // Gold (XAUT), which tracks the gold price; the quoted price comes from
  // gold-api.com (see market.ts). Both sources are labelled in the API.
  { pair: "XAUUSD", coingeckoId: "tether-gold", bitgetSymbol: "", decimals: 1 },
];

/**
 * A risk profile, mirroring the Rust `RiskProfile` in
 * contract/src/logic.rs field-for-field. The demo profiles below are
 * PUBLIC defaults used for the no-signup demo only — a real user's profile
 * is sealed in the TEE contract and the server never sees it.
 */
export interface RiskProfile {
  version: 1;
  max_position_pct: number;
  max_leverage: number;
  max_daily_loss_pct: number;
  min_risk_reward: number;
  blacklisted_pairs: string[];
  max_open_risk_pct: number;
  /** Optional daily risk budget (v0.2.0) — see contract/src/logic.rs. */
  max_daily_risk_pct?: number;
}

export const DEMO_PROFILES: Record<string, RiskProfile> = {
  conservative: {
    version: 1,
    max_position_pct: 1.0,
    max_leverage: 2,
    max_daily_loss_pct: 1.0,
    min_risk_reward: 2.0,
    blacklisted_pairs: ["ZECUSDT"],
    max_open_risk_pct: 3.0,
    max_daily_risk_pct: 2.0,
  },
  moderate: {
    version: 1,
    max_position_pct: 2.0,
    max_leverage: 5,
    max_daily_loss_pct: 3.0,
    min_risk_reward: 1.5,
    blacklisted_pairs: [],
    max_open_risk_pct: 6.0,
    max_daily_risk_pct: 4.0,
  },
  aggressive: {
    version: 1,
    max_position_pct: 5.0,
    max_leverage: 10,
    max_daily_loss_pct: 5.0,
    min_risk_reward: 1.2,
    blacklisted_pairs: [],
    max_open_risk_pct: 15.0,
    max_daily_risk_pct: 10.0,
  },
};

export const DEMO_PROFILE_NAMES = Object.keys(DEMO_PROFILES);

/** Contract tail inside the tenant namespace (see docs/SETUP-T3.md). */
export const CONTRACT_TAIL = "risk-vault";
/** Second map tail: per-DID per-day booked risk (v0.2.0 commit feature). */
export const USAGE_TAIL = "risk-usage";
export const CONTRACT_VERSION_DEFAULT = "0.2.0";
