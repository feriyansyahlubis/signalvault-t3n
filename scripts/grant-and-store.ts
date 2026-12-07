/**
 * LIVE-mode finishing steps (SETUP-T3.md steps 5–6):
 *  5. Grant the agent exactly `check` on the risk-vault contract.
 *  6. Store the operator's own risk profile (self call, no grant needed).
 *
 *   npm run grant-and-store
 *
 * Requires T3N_API_KEY + ORG_DID + AGENT_DID + SIGNALVAULT_CONTRACT in
 * the environment. Prints only DIDs and booleans — no key material.
 * Run once; re-running re-grants (idempotent) and re-stores (overwrite).
 */
import { readFile } from "node:fs/promises";
import { loadConfig } from "../src/config.js";
import { connectLive, grantAgentCheck, storeProfile } from "../src/t3n.js";
import type { RiskProfile } from "../src/config.js";

async function main(): Promise<void> {
  const cfg = loadConfig();
  if (!cfg.agentDid) throw new Error("AGENT_DID is not set — run setup-agent / mint-agent-key first");
  const session = await connectLive(cfg);
  console.log(`Connected as ${session.tenantDid} (${cfg.t3nEnv})`);

  await grantAgentCheck(session, cfg.agentDid);
  console.log(`granted ${cfg.agentDid} → ${session.contractName}:check`);

  const profile = JSON.parse(
    await readFile(new URL("../contract/examples/profile.json", import.meta.url), "utf8"),
  ) as RiskProfile;
  const { stored } = await storeProfile(session, profile);
  console.log(`profile stored: ${stored} (owner ${session.tenantDid})`);
  console.log("Next: npm start, then POST /api/check (see docs/SETUP-T3.md step 7)");
}

void main().catch((err) => {
  console.error("grant-and-store failed:", String((err as Error).message));
  process.exit(1);
});
