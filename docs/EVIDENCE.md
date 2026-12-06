# EVIDENCE — SignalVault v0.2.0 (verifiable, reproducible)

> Every claim below can be reproduced with one command: `npm run verify`
> (7/7 checks, 7 Des 2026 ~05:15 WIB). No live T3 account is needed for
> any of it. Live-mode claims (contract registration, `/api/check` 200)
> are still open — they need the human blocker in `docs/SETUP-T3.md`.

## 1. Contract (Rust → WASM)

- `cargo test` — **17/17 passed** (10 original + 7 new for the v0.2.0
  daily-budget commit: backward-compatible v1 profiles, budget
  validation, day validation, commit-requires-day, accumulate/block at
  cap, no-budget no-op, bad amounts rejected).
- `npm test` — **29/29 passed** (TypeScript: whale/macro/rank/XAU/score).
- WASM component: **197.534 bytes**, sha256
  `266b3795651397d0d1f3f6d85192a8ee5f60f5533ffad6f3550cbc6135d0f0cf`
  (built 6 Des 2026 21:59 UTC, `cargo build --target wasm32-wasip2 --release`).
- `wasm-tools component wit` — exports `z:signalvault/contracts@0.2.0`
  (`store` / `check` / `forget`); imports
  `host:tenant/tenant-context@2.0.0`,
  `host:interfaces/{logging,kv-store}@2.4.0` (+ standard WASI).

## 2. Dry run against live prices (6 Des 2026 22:12 UTC / 7 Des 05:12 WIB)

```
SignalVault dry run — 2026-12-06T22:12:06.621Z
mode: local (mirror checks only)
whale: BUY (strength 2, binance 24h net -17.8% of TVL — defillama api.llama.fi/cexs)
gold macro: BULLISH (3) — DXY -0.13%, US10Y -0.05pp, VIX 21.7, SPX -1.47%
  -- suppressed XAUUSD: no SMC direction: r24 2.64%, r6 -0.20%, price 3795.15 vs swing 3665.7-3826.6
No signals right now (all pairs NEUTRAL, below the score bar, or suppressed).
```

An earlier run the same session (22:03 UTC) did publish a signal, showing
the verdicts work end to end:

```
SHORT ZECUSDT  score 10/10  entry 817.74  SL 839.42  TP1 785.23  TP2 763.56
  24h -4.08%  6h -1.05%  source: coingecko · whale BUY · solana trending #2
  [conservative] BLOCKED (leverage, pair, risk_reward)
  [moderate] APPROVED
  [aggressive] APPROVED
```

## 3. Daily-budget commit demo (v0.2.0, from the same dry run)

Moderate profile, budget 4%/day, trade size 1% (synthetic BTC signal —
no live signal existed at 22:12 UTC, labelled as such on screen):

```
commit #1: BOOKED — remaining 3.0%
commit #2: BOOKED — remaining 2.0%
commit #3: BOOKED — remaining 1.0%
commit #4: BOOKED — remaining 0.0%
commit #5: REFUSED (budget) — remaining 0.0%
```

Four bookings fill the budget exactly; the fifth is refused and books
nothing. The same logic is unit-tested in `contract/tests/logic.rs`
(`apply_commit_accumulates_and_blocks_at_cap`) and mirrored in
`src/risk.ts` (`DailyRiskLedger`).

## 4. MCP server (stdio JSON-RPC, 6 Des 2026 22:04 UTC)

`initialize` → `protocolVersion 2024-11-05`, `serverInfo signalvault 0.2.0`;
`tools/list` → `get_signals`, `check_signal`, `commit_signal`;
`tools/call get_signals {profile: moderate}` → live ZECUSDT SHORT 10/10
(entry 822.42, Bitget futures 823.29) with a mirror verdict
(`allPassed: true`, `dailyRiskRemaining: 4`).

## 5. Server smoke test (part of `npm run verify`, scratch port 3199)

`/api/signals 200`, `/api/profiles 200`, `/api/analytics 200`,
`/api/history 200`, `/api/demo-check 200` — all green.

## 6. What is NOT yet evidenced (open, needs a human)

- [ ] Contract registered on T3N testnet (`contract_id` — returned once)
- [ ] `check` invoked live through the agent key (`/api/check` 200)
- [ ] Second map `z:<tid>:risk-usage` created (done automatically by
      `npm run register-contract` — see `src/t3n.ts`)
- [ ] Public deploy + demo video + DoraHacks BUIDL submit

## 7. How to reproduce

```bash
git clone https://github.com/feriyansyahlubis/signalvault-t3n
cd signalvault-t3n
npm install
npm run verify   # 7/7: cargo test + npm test + wasm build/wit + tsc + dry-run + MCP + server smoke
```

`cargo test` needs the Rust toolchain + `wasm32-wasip2` target;
`wasm-tools` is only needed for the interface check step.
