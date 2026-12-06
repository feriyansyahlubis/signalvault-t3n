# signalvault-risk-vault (TEE contract) — v0.2.0

A user's private trading risk profile, sealed inside a Terminal 3 (T3N)
Trusted Execution Environment. The agent only ever gets yes/no answers.

## Functions

| Function | Who may call it | What it does |
|---|---|---|
| `store` | The user, for themselves | Validates a risk profile and saves it to `z:<tid>:risk-vault` under the user's DID |
| `check` | The user, or an agent they granted | Answers the rules asked with `true` / `false` — never a value. With `commit_risk_pct` (+ `day`) it also books the risk into the day's in-enclave total (see below); a rejected commit books nothing |
| `forget` | The user, for themselves | Deletes the user's profile |

## Risk profile

```json
{
  "version": 1,
  "max_position_pct": 2.0,
  "max_leverage": 5,
  "max_daily_loss_pct": 3.0,
  "min_risk_reward": 1.5,
  "blacklisted_pairs": ["ZECUSDT"],
  "max_open_risk_pct": 6.0,
  "max_daily_risk_pct": 4.0
}
```

`max_daily_risk_pct` (v0.2.0, optional) is the daily risk budget: the
most the user will let the agent book through `check` calls in one UTC
day. Old v1 profiles without the field still parse — they simply have no
budget, and a commit is then a no-op pass. When present it must be at
least `max_position_pct` (otherwise no single trade could ever be booked).

## Check rules

`check` takes `{ "rules": { ... }, "day": "YYYY-MM-DD"? }` and answers
only the rules present:

| Rule | Example | True when |
|---|---|---|
| `position_pct` | `1.0` | ≤ `max_position_pct` |
| `leverage` | `3` | ≤ `max_leverage` |
| `pair` | `"BTCUSDT"` | Not in `blacklisted_pairs` |
| `risk_reward` | `1.5` | ≥ `min_risk_reward` |
| `daily_loss_pct` | `0.4` | ≤ `max_daily_loss_pct` |
| `open_risk_pct` | `2.0` | ≤ `max_open_risk_pct` |
| `commit_risk_pct` | `1.0` | See "Committing risk" — answered as `daily_risk` |

Boundary values pass. Unknown rule keys and empty rule sets are rejected
(fail closed). Errors name the field, never the value.

## Committing risk (v0.2.0) — the enclave is the enforcement point

A plain `check` is stateless: an agent could approve 100 trades at 1%
one after another and nothing in the enclave would stop it. The commit
closes that hole:

1. The caller adds `commit_risk_pct` (percent of account this trade
   would risk) to the rules and `day` (`YYYY-MM-DD`, UTC) to the envelope.
2. The contract loads today's cumulative booked risk for that DID from
   the second map, `z:<tid>:risk-usage` (key `<did-hex>:<day>`).
3. It answers `daily_risk`: `true` when cumulative + commit ≤
   `max_daily_risk_pct`.
4. **Only when every rule passes** does it write back the new cumulative
   — decision and booking in the same enclave call, so a rejected commit
   never books risk and the agent cannot approve-then-overspend.

Notes:

- A commit without `day` fails closed (`InvalidInput("day")`).
- A commit-only check (no other rules) is allowed — the `daily_risk`
  answer is the whole verdict.
- Usage rows are day-scoped and inert without a profile; `forget`
  deletes the profile, and rows for past days simply stop mattering.
- The day comes from the caller (the contract has no clock import);
  lying about the day only weakens enforcement for the caller's own
  user, and the server always sends the UTC day.

## Build and test

```bash
rustup target add wasm32-wasip2
cargo test                                        # 17 unit tests, native
cargo build --target wasm32-wasip2 --release      # → target/wasm32-wasip2/release/signalvault_risk_vault.wasm
wasm-tools component wit target/wasm32-wasip2/release/signalvault_risk_vault.wasm
```

## Interface

`wit/world.wit` declares package `z:signalvault@0.2.0`, world
`signalvault-risk-vault`, importing the `tenant-base` host interfaces
(`host:tenant/tenant-context@2.0.0`, `host:interfaces/logging@2.4.0`,
`host:interfaces/kv-store@2.4.0`) and exporting `contracts`
(`store`/`check`/`forget` over the `generic-input` envelope), exactly as
documented at docs.terminal3.io ("Write your TEE contract").

The `wit/deps/` files are hand-written from the public documentation —
only the functions this contract uses are declared, so the import type
stays minimal. The logic (`src/logic.rs`) is original to this project:
risk-profile validation and the seven yes/no rules above. The dispatch
skeleton (`src/lib.rs`) follows the documented walkthrough pattern.
