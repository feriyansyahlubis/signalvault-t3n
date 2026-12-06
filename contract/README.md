# signalvault-risk-vault (TEE contract)

A user's private trading risk profile, sealed inside a Terminal 3 (T3N)
Trusted Execution Environment. The agent only ever gets yes/no answers.

## Functions

| Function | Who may call it | What it does |
|---|---|---|
| `store` | The user, for themselves | Validates a risk profile and saves it to `z:<tid>:risk-vault` under the user's DID |
| `check` | The user, or an agent they granted | Answers the rules asked with `true` / `false` — never a value |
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
  "max_open_risk_pct": 6.0
}
```

## Check rules

`check` takes `{ "rules": { ... } }` and answers only the rules present:

| Rule | Example | True when |
|---|---|---|
| `position_pct` | `1.0` | ≤ `max_position_pct` |
| `leverage` | `3` | ≤ `max_leverage` |
| `pair` | `"BTCUSDT"` | Not in `blacklisted_pairs` |
| `risk_reward` | `1.5` | ≥ `min_risk_reward` |
| `daily_loss_pct` | `0.4` | ≤ `max_daily_loss_pct` |
| `open_risk_pct` | `2.0` | ≤ `max_open_risk_pct` |

Boundary values pass. Unknown rule keys and empty rule sets are rejected
(fail closed). Errors name the field, never the value.

## Build and test

```bash
rustup target add wasm32-wasip2
cargo test                                        # 10 unit tests, native
cargo build --target wasm32-wasip2 --release      # → target/wasm32-wasip2/release/signalvault_risk_vault.wasm
wasm-tools component wit target/wasm32-wasip2/release/signalvault_risk_vault.wasm
```

## Interface

`wit/world.wit` declares package `z:signalvault@0.1.0`, world
`signalvault-risk-vault`, importing the `tenant-base` host interfaces
(`host:tenant/tenant-context@2.0.0`, `host:interfaces/logging@2.4.0`,
`host:interfaces/kv-store@2.4.0`) and exporting `contracts`
(`store`/`check`/`forget` over the `generic-input` envelope), exactly as
documented at docs.terminal3.io ("Write your TEE contract").

The `wit/deps/` files are hand-written from the public documentation —
only the functions this contract uses are declared, so the import type
stays minimal. The logic (`src/logic.rs`) is original to this project:
risk-profile validation and the six yes/no rules above. The dispatch
skeleton (`src/lib.rs`) follows the documented walkthrough pattern.
