/**
 * One-time live setup: create the organisation + the SignalVault agent and
 * fund the agent with 5 credits from the caller's own balance.
 * Requires T3N_API_KEY in the environment. If ORG_DID is already set, it
 * is reused (creating an organisation is NOT idempotent — never run this
 * twice blindly).
 *
 *   npm run setup-agent
 *
 * Prints ORG_DID / AGENT_DID / AGENT_API_KEY. The agent API key is shown
 * ONCE — copy it into the .env / secret store immediately, never commit it.
 */
import { loadConfig } from "../src/config.js";
import { connectLive, setupOrganisationAndAgent } from "../src/t3n.js";

async function main(): Promise<void> {
  const cfg = loadConfig();
  const session = await connectLive(cfg);
  console.log(`Connected as ${session.tenantDid} (${cfg.t3nEnv})`);

  if (cfg.orgDid) {
    console.log(`ORG_DID already set (${cfg.orgDid}) — reusing it.`);
    console.log("To create the agent in this org, run the CLI instead:");
    console.log(`  npx -p @terminal3/t3n-sdk t3n agent create --org "${cfg.orgDid}" --name "SignalVault" --env ${cfg.t3nEnv} --json`);
    return;
  }

  const { orgDid, agentDid, agentApiKey } = await setupOrganisationAndAgent(
    session,
    "SignalVault",
    "SignalVault",
  );
  console.log("\n--- SAVE THESE (do not commit) ---");
  console.log(`ORG_DID=${orgDid}`);
  console.log(`AGENT_DID=${agentDid}`);
  console.log(`AGENT_API_KEY=${agentApiKey || "(see createAgent output — shown once)"}`);
  console.log("\nNext: grant the agent `check` (see docs/SETUP-T3.md step 5),");
  console.log("then register the contract: npm run register-contract");
}

void main().catch((err) => {
  console.error("setup-agent failed:", String((err as Error).message));
  process.exit(1);
});
