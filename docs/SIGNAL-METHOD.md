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

- Position size: **1% of account** (`suggestedRiskPct`)
- Leverage: **3x** (`suggestedLeverage`)

These are the numbers the enclave judges against the user's sealed
profile: `position_pct ≤ max_position_pct`, `leverage ≤ max_leverage`,
`pair` not blacklisted, `risk_reward ≥ min_risk_reward`,
`daily_loss_pct ≤ max_daily_loss_pct`, `open_risk_pct ≤ max_open_risk_pct`.
Boundary values pass. The full rule set lives in `contract/src/logic.rs`
and its mirror in `src/risk.ts` — the two must stay in lock-step.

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
