# Signal method — what the engine actually does

No black box, no backtested-accuracy claim, no win-rate promise. The engine
is a small, documented momentum heuristic over public prices. It exists to
give the risk-profile check something real to judge — the product is the
**check**, not the prediction.

## Data (all public, free, no key)

| Pair | Price + 24h chart | Cross-check |
|---|---|---|
| BTCUSDT, ETHUSDT, SOLUSDT, XRPUSDT, ZECUSDT | CoinGecko `market_chart` (hourly closes, 24h) | Bitget USDT-FUTURES ticker |
| XAUUSD | gold-api.com `price/XAU` for the quote; Tether Gold (XAUT) CoinGecko chart for momentum | — |

Every signal carries `priceSource` and `fetchedAt`. If **all** live sources
fail, the engine serves a fixed, clearly-labelled **SAMPLE snapshot**
(`sample: true`, round prices, dated 2026-12-07) so the dashboard still
renders. Sample data is never presented as live.

Binance spot was tested from this environment and returns empty responses,
so it is not used. Prices are fetched with a 12 s timeout and one retry;
a pair that fails is reported in `failed`, not invented.

## Rules (see `src/signals.ts`)

From the hourly closes compute:

- `r24` = 24h return (last close vs first close)
- `r6` = 6h return (last close vs close 6h ago)
- 24h close range = max(close) − min(close)

**Direction**

- LONG when `r24 >= +0.5%` and `r6 >= 0`
- SHORT when `r24 <= −0.5%` and `r6 <= 0`
- Otherwise NEUTRAL — no signal is published for that pair.

**Score (0–10)**

- 5 base points
- up to +3 for `|r24|` (full at a 4% move)
- +2 when the 6h move agrees in sign with the 24h move

Only score **≥ 6** is published. A signal is therefore a pair where the
day's move is meaningful, the last 6 hours agree with it, and the move is
large enough to matter.

**Levels**

- Stop distance = **half the 24h close range** (a transparent volatility
  proxy, labelled `stopPct` in the API). It is not ATR and not claimed to be.
- LONG: SL = entry − risk, TP1 = entry + 1.5·risk, TP2 = entry + 2.5·risk
  (SHORT mirrored).
- The risk:reward used in the profile check is **1.5** (TP1, the
  conservative figure).

**Proposed trade parameters (sent to the check)**

- Position size: **1% of account** (`suggestedRiskPct`) — **except ZECUSDT
  at 0.5%**: ZEC is a small alt where one whale moves the price (whale
  skill), so the engine proposes half size.
- Leverage: **3x** (`suggestedLeverage`) for crypto, **2x for XAUUSD**
  (gold's lower volatility + the signal room's small-lot discipline).

These are the numbers the enclave judges against the user's sealed
profile: `position_pct ≤ max_position_pct`, `leverage ≤ max_leverage`,
`pair` not blacklisted, `risk_reward ≥ min_risk_reward`,
`daily_loss_pct ≤ max_daily_loss_pct`, `open_risk_pct ≤ max_open_risk_pct`.
Boundary values pass. The full rule set lives in `contract/src/logic.rs`
and its mirror in `src/risk.ts` — the two must stay in lock-step.

## Skill layers — confirmations, never triggers (added 7 Des 2026)

Every layer below adjusts the score by at most **±1** or vetoes a signal
outright; none of them can create a signal from nothing, and every one
fails safe to "no adjustment" when its source is unreachable. Each signal
carries a `reasons[]` audit trail naming what applied. Pure functions
are unit-tested (`npm test`, `test/*.test.ts`).

### Whale flows — `src/whale.ts` (skill: arkham-whale-flows)

- Source: DeFiLlama `api.llama.fi/cexs` (free, no key). Binance
  `inflows_24h` / `currentTvl` = net 24h flow as a share of TVL.
- Reading (the endpoint has NO outflow field): net inflow to exchanges
  = whales preparing to sell (SELL pressure); net outflow = withdrawals
  to cold wallets = accumulation (BUY bias).
- Bands: ratio ≤ −5% → BUY strong; −5%..−1% → BUY; −1%..+1% → NEUTRAL;
  +1%..+5% → SELL; ≥ +5% → SELL strong.
- Score: agreeing flow +1, opposing flow −1.
- Deliberately NOT used: the Arkham trial API (requires a card; the user
  said SKIP — $1,500/mo auto-subscription risk) and X alert sweeping
  (X blocks automated reads from this environment; stays a manual ops
  step for the signal rooms).

### Market rank — `src/rank.ts` (skill: crypto-market-rank)

- Sources: Binance Web3 public feeds, no key — `token-rank` Trending
  (Solana, 24h) + `smart-money-inflow` (Solana, 24h).
- Only **SOL and ZEC** map cleanly (their token lives on Solana).
  BTC/ETH/XRP have no clean chain mapping here — their rank is honestly
  `null`, never borrowed from a wrapped token.
- Score: top-10 trending AND 24h buy volume > sell volume confirms the
  direction (+1); 24h sells beating buys by >10% against the direction
  = distribution (−1).

### XAUUSD SMC-lite — `src/xau.ts` (skill: xauusd-smc-signals)

The momentum path is replaced for gold by SMC over hourly GC=F candles
(Yahoo Finance, free) + the live spot quote:

- **Zone score 0–10** with the skill's weights: freshness 30%,
  departure 25%, HTF alignment 20%, time-at-level 10%, zone width 10%,
  volume 5%. Bar **7** in a kill zone, **8** outside it.
- **SL = swing high/low ± 17 points** (the room's M15 rule — SignalVault
  refreshes every 15 minutes). TP1 1.5R, TP2 2.5R, RR ≥ 1:1.5 enforced.
- **Kill zones (WIB):** London 14:00–17:00, NY 19:00–22:00. Outside them
  the bar is 8.
- **News guard:** no NEW XAU signal within 2h before a high-impact event
  in `config/news-guard.json` (FOMC, CPI, NFP, PPI, Retail Sales, PCE —
  room rule). Ops keeps that file current.
- **Expiry 1 hour** (room rule): every XAU signal carries `expiresAt`;
  the server drops expired signals from `/api/signals`.
- **Spot/futures calibration:** GC=F levels are shifted by the live
  offset (spot − futures last close), recomputed every run.
- If GC=F is unreachable, XAU falls back to the plain momentum path and
  says so in `priceSource` (`SMC candles unavailable — momentum
  fallback`), with the bar raised to 8 when macro sentiment is neutral.

### Gold macro sentiment — `src/macro.ts` (skill: gold-macro-sentiment)

- Sources: Yahoo Finance daily closes for DXY (`DX-Y.NYB`), US 10Y
  (`^TNX`), VIX (`^VIX`), S&P 500 (`^GSPC`).
- Score −4..+4 (+1 per bullish factor, −1 per bearish): DXY down ≥0.1%
  bullish / up bearish; US10Y down ≥0.02pp bullish / up bearish;
  VIX > 25 bullish (risk-off) / < 15 bearish; SPX down ≥0.5% bullish
  (risk-off rotation). SPX up is NOT scored bearish — liquidity
  expansion lifts gold too.
- Bias: score ≥ +2 BULLISH, ≤ −2 BEARISH, else NEUTRAL.
- Gate: a strong sentiment (|score| ≥ 2) against the technical direction
  **vetoes** the XAU signal; neutral sentiment (0) raises the bar to 8.
- Deliberately NOT used as an intraday input: COT CFTC (weekly, slow —
  never a reason for one M5/M15-scale signal), ETF holdings, central-bank
  buying, COMEX delivery (weekly/quarterly context, not intraday).

### What was assessed and NOT applied

- **trading-signal (smart-money on-chain signals):** the feed returns
  per-token microcap trades on BSC/Solana (e.g. freshly launched
  tokens), not signals for majors — attaching it to BTC/ETH/SOL would be
  misleading, so it is not wired in. Its principles (prefer `active`
  signals, weight by `smartMoneyCount`, distrust high `exitRate`) are
  documented here for the day a majors feed exists.
- **Contract rules:** the six enclave rules are unchanged. The skills
  map to signal quality + proposed parameters (size/leverage), not to
  new enclave rules — adding a rule would force a contract re-registration
  and a WIT change for no traction gain.

## What it is NOT

- Not a prediction of where price goes. Momentum agrees with itself until
  it doesn't; a 24h up-move can reverse in an hour.
- Not backtested. No historical win rate is claimed anywhere in this repo.
- Not execution. SignalVault never places a trade, holds funds, or sees a
  wallet. It only says whether a proposed trade fits a risk profile.
- Not financial advice. The dashboard carries that disclaimer on every page.

## Refresh cadence

Signals refresh every **15 minutes** on the server (and on every
`/api/signals` read of a stale cache). A pair can flip NEUTRAL between
refreshes; the dashboard shows the generation time of each run.
