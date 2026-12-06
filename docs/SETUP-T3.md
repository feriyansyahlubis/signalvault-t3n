# Terminal 3 setup — what a human must do (once)

SignalVault runs in **LOCAL mode** with no credentials at all (signals from
live public prices, risk checks against public demo profiles via the local
mirror). Going **LIVE** — real TEE checks, real traction — needs the steps
below. Nothing here can be done by the agent alone: the claim page needs a
human sign-in with a work email, and keys are shown once.

## 0. What you need

- A **work email** you can open (the claim page signs in with email).
  Suggested: `feriyansyahlubis@gmail.com` (the same address used for the
  DoraHacks account) — or any work email the team controls. Decide once;
  the tenant DID is bound to that sign-in.
- ~15 minutes, and a password manager to paste keys into immediately.

## 1. Claim the developer key + test credits

1. Go to **https://www.terminal3.io/claim-page** and sign in with the work email.
2. Copy the **API key** the moment it appears — it is shown **ONCE**.
   There is no way to view it again; revisiting the page mints a new key.
3. Save it as `T3N_API_KEY` in your secret store (and in the server's `.env`).
4. Note the test credits granted. They cover the whole competition period.

## 2. Create the organisation + agent (CLI, 2 minutes)

From this repo, with `T3N_API_KEY` exported:

```bash
export T3N_API_KEY="<paste it here>"
npx -p @terminal3/t3n-sdk t3n org create --name "SignalVault" --env testnet --json
# { "organisationDid": "did:t3n:..." }
export ORG_DID="did:t3n:..."

npx -p @terminal3/t3n-sdk t3n agent create --org "$ORG_DID" --name "SignalVault" --env testnet --json
# { "agentDid": "did:t3n:...", "apiKey": "t3n_key_...", "keyId": "..." }
export AGENT_DID="did:t3n:..."
export AGENT_API_KEY="t3n_key_..."   # shown ONCE — save it now

# Fund the agent with 5 credits from your own balance (1 credit = 1,000,000 base units)
npx -p @terminal3/t3n-sdk t3n agent fund --agent "$AGENT_DID" --amount 5000000 --note "initial credit" --env testnet
```

(Or run `npm run setup-agent`, which does the same three calls in code.
Do NOT run it twice: creating an organisation is not idempotent.)

## 3. Register the TEE contract

```bash
npm run contract:build        # builds contract/target/.../signalvault_risk_vault.wasm
npm run register-contract
# registered z:<tid>:risk-vault as contract id NNN — SAVE IT
```

Save the printed values into `.env`:

```bash
SIGNALVAULT_CONTRACT=z:<tid>:risk-vault
SIGNALVAULT_CONTRACT_VERSION=0.1.0
SIGNALVAULT_CONTRACT_ID=NNN
```

Registration returns the numeric `contract_id` **only here**. There is no
API to look it up later; if you lose it, bump `SIGNALVAULT_CONTRACT_VERSION`
and re-register (the script then moves the map ACL to the new id).

The script also creates the private map `z:<tid>:risk-vault`, readable and
writable **only** by that contract id.

## 4. Start the server in LIVE mode

```bash
cp .env.example .env   # then fill in the values from steps 1–3
npm start              # http://localhost:3000
```

`GET /api/health` should show `"mode": "live"` and the contract name.

## 5. Grant the agent `check` (per user, as that user)

An agent can call nothing until the user grants it. The user (signed in
with their own key) runs, once:

```ts
// in a script authenticated as the USER (their own T3N_API_KEY):
await t3n.updateMemberDelegation(
  fanOutGrant({ grantee: agentDid, contract_id: contractName, scopes: [], allowed_hosts: [] }, ["check"]),
);
```

Grants expire after 90 days by default. `store` and `forget` are never
granted — and the contract refuses delegated `store`/`forget` anyway as a
second line of defence.

## 6. Store a risk profile (per user, as that user)

```ts
await t3n.executeAndDecode({
  contract_id: contractName,
  contract_version: await getContractVersion(getNodeUrl(), contractName),
  function_name: "store",
  input: {
    version: 1,
    max_position_pct: 2.0,
    max_leverage: 5,
    max_daily_loss_pct: 3.0,
    min_risk_reward: 1.5,
    blacklisted_pairs: ["ZECUSDT"],
    max_open_risk_pct: 6.0,
  },
});
```

See `contract/examples/profile.json` for the exact shape.

## 7. Verify a live check end-to-end

```bash
curl -X POST http://localhost:3000/api/check \
  -H 'content-type: application/json' \
  -d '{"pii_did":"did:t3n:<user>","rules":{"position_pct":1,"leverage":3,"pair":"BTCUSDT","risk_reward":1.5,"daily_loss_pct":0,"open_risk_pct":1}}'
# { "answers": {...}, "all_passed": true, "checkMode": "live-tee" }
```

The call is billed to the **agent's** credits, not the user's. If it 403s,
the agent is out of credit (top it up, step 2) or was never granted `check`
(step 5).

## 8. Publish the agent card (ERC-8004, optional but recommended)

```bash
npx -p @terminal3/t3n-sdk t3n agent create-card --did "$AGENT_DID"
# writes agent-card.json (max 16 KiB) — commit it to this repo
```

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `InsufficientCreditError` | The AGENT ran out — fund it (step 2). Never reuse `T3N_API_KEY` for agent calls. |
| `version … is not higher than current version` | Already registered — bump `SIGNALVAULT_CONTRACT_VERSION` and re-run. |
| `store`/`check` fails `AccessDenied` on the map | Map missing or ACL points at an old contract id — re-run `register-contract` with a bumped version. |
| `tenant not found` | The DID was constructed/derived instead of read from the session — always use `did.value` after `authenticate()`. |
| Agent `invoke` 403 | Not granted `check`, grant expired (90d), or agent out of credit. |
