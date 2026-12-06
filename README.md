# SignalVault — trading signals checked against your sealed risk profile

> Built for the **Terminal 3 Build+Scale Agent Micro Grant** (DoraHacks, deadline 24 Dec 2026).
> Live demo: _(deploy URL here after launch — see docs/LAUNCH-PLAN.md)_

You want an AI agent to tell you whether a trade fits **your** risk limits —
but you don't want to tell anyone what those limits are. SignalVault seals
your risk profile (max position size, leverage, daily-loss cap, minimum
risk:reward, blacklisted pairs) inside a **Terminal 3 (T3N) TEE contract**.
The agent asks the enclave one question per signal — *"does this trade pass
this user's profile?"* — and gets **yes/no answers only**. It never sees a
number.

## What it does

- **Signals** for BTC/ETH/SOL/XRP/ZEC + XAUUSD from public prices
  (CoinGecko spot + Bitget futures cross-check + gold-api for XAU), with a
  simple, documented momentum method — see `docs/SIGNAL-METHOD.md`. No
  accuracy claim, no profit promise, no trade execution, ever.
- **Risk check** per signal against a sealed profile in the TEE contract
  (`contract/`, Rust → WASM component, `store`/`check`/`forget`).
  **v0.2.0: `check` can also commit** — with `commit_risk_pct` (+ UTC
  `day`) the enclave books the trade's risk into the profile's daily
  budget (`max_daily_risk_pct`) in the same call; a rejected commit books
  nothing, so the agent cannot approve-then-overspend.
- **Signal history** — every published signal is archived (`GET
  /api/history`): entry/SL/TP plus the outcome vs the latest live price
  (an observation, never a backtest or win rate).
- **MCP server** — `npm run mcp` serves SignalVault over stdio JSON-RPC
  (tools `get_signals`, `check_signal`, `commit_signal`) for Claude Code /
  Claude Desktop / Cursor. Agent card at `/.well-known/agent-card.json`.
- **One-command verification** — `npm run verify` runs the Rust tests,
  the WASM build + interface check, `tsc`, the dry run, an MCP smoke
  test and a server smoke test, and prints a total.
- **Public dashboard** with the traction proof the grant is judged on:
  total checks, unique DIDs (hashed, never stored raw), checks/day, and
  the T3N usage-report counts in live mode.
- **No signup, no wallet** to try it: three public demo profiles
  (conservative / moderate / aggressive) run against the local mirror so
  anyone can click and see an approval or a block in one second.

## Quick start (local demo, no credentials)

```bash
npm install
npm run verify             # everything: Rust + TS tests, WASM, tsc, dry-run, MCP, server smoke
npm run contract:test      # 17 Rust unit tests (risk-vault logic)
npm test                   # 29 TypeScript unit tests (whale/macro/rank/XAU/score)
npm run dry-run            # live prices → signals → demo-profile verdicts
npm run mcp                # MCP server on stdio (Claude Code / Desktop / Cursor)
npm start                  # http://localhost:3000
```

## Going live (needs a human, once)

1. Claim a key at https://www.terminal3.io/claim-page (work email; the key
   is shown **once**).
2. `npm run setup-agent` — creates the org + agent, funds it 5 credits.
3. `npm run register-contract` — registers the WASM contract, creates its
   private map. Save the printed `contract_id`.
4. Fill `.env` (see `.env.example`), `npm start` — `/api/health` shows
   `"mode": "live"`.

Full steps, grants, and troubleshooting: [`docs/SETUP-T3.md`](docs/SETUP-T3.md).

## Layout

```
contract/            Rust TEE contract (signalvault-risk-vault)
  wit/               world.wit + hand-written host-interface deps (from docs)
  src/logic.rs       risk-profile validation + the six yes/no rules
  src/lib.rs         dispatch (store / check / forget)
  tests/logic.rs     10 unit tests
src/                 TypeScript agent + HTTP server (no framework)
  market.ts          CoinGecko / Bitget / gold-api fetchers
  signals.ts         signal engine (documented heuristic)
  risk.ts            local mirror of the contract rules (demo mode)
  t3n.ts             T3N session, register, store, grant, invoke, usage
  analytics.ts       JSON traction store (DIDs hashed)
  server.ts          dashboard + JSON API
dashboard/public/    static dashboard (no build step)
scripts/             dry-run, verify-setup, register-contract, setup-agent
docs/                SETUP-T3.md, SIGNAL-METHOD.md, LAUNCH-PLAN.md
```

## API

| Route | What |
|---|---|
| `GET /api/health` | `{ ok, mode: "live" \| "local", t3n, time }` |
| `GET /api/signals?profile=moderate` | Latest signals + demo-profile approval |
| `GET /api/history?limit=30` | Archived signals + outcome vs latest live price |
| `GET /api/profiles` | The three public demo profiles |
| `POST /api/demo-check` `{ profile, pair, commit? }` | Record one demo check (local mirror); `commit: true` books the trade's risk into the demo profile's daily budget |
| `POST /api/check` `{ pii_did, rules, day? }` | **Live only** — TEE `check` via the agent key |
| `GET /api/analytics` | Traction summary (local + T3N when live) |
| `GET /.well-known/agent-card.json` | Agent card (capabilities, TEE contract, MCP) |

## Honesty notes

- Signals are a heuristic. Nothing here predicts prices or promises profit.
- Sample data is used **only** when every live price feed fails, and is
  always labelled `sample: true` with a visible dashboard warning.
- Demo-profile clicks are counted separately and never as users. Unique
  DIDs come only from real `check` calls; DIDs are SHA-256 hashed before
  storage.
- The `wit/deps/` WIT files were written from the public T3 documentation
  (only the functions used are declared). They must be re-verified against
  the host at registration time — registration is the moment the import
  type is actually checked. See `contract/README.md`.

## Status

- [x] TEE contract v0.2.0: tests 17/17, WASM component builds (197.534 bytes, sha256 `266b3795651397d0d1f3f6d85192a8ee5f60f5533ffad6f3550cbc6135d0f0cf`), interface
      verified with `wasm-tools` (imports `host:tenant/tenant-context@2.0.0`,
      `host:interfaces/{logging,kv-store}@2.4.0`; exports `z:signalvault/contracts@0.2.0`).
      New in v0.2.0: stateful daily-risk commit (`commit_risk_pct` + `day`,
      second map `z:<tid>:risk-usage`); old v1 profiles still parse.
- [x] Agent + dashboard: local dry-run verified against live prices;
      signal history + outcome (`/api/history`); MCP server (3 tools);
      agent card; `npm run verify` 7/7 green (see `docs/EVIDENCE.md`).
- [ ] **Blocker: T3 account + org + key** (human, ~15 min — `docs/SETUP-T3.md`)
- [ ] Live contract registration (`contract_id` — returned once at register)
- [ ] Public deploy + demo video + DoraHacks BUIDL submit (target: day 7)

## Submission checklist

- [x] Core running + tests green (`npm run verify` 7/7)
- [x] TEE contract built (v0.2.0, WASM sha256 published in `docs/EVIDENCE.md`)
- [ ] TEE contract registered live (`contract_id` — needs the human blocker)
- [ ] `check` verified against the live testnet (`/api/check` 200)
- [ ] Demo video (~2 min, script in `DEMO.md`)
- [ ] Public deploy (Vercel) + dashboard live
- [x] Repo public on GitHub (MIT)
- [ ] DoraHacks BUIDL submitted (repo link + video)
- [ ] Traction push: daily X posts with signal cards (tag @terminal3io) + Telegram @terminal3developer until 24 Dec

## License

MIT.
