/**
 * One-time recovery: the first agent's API key was shown once by
 * `setup-agent` and lost (masked in tool output before it could be saved
 * to .env). Mint a SECOND agent in the existing org and write its key
 * STRAIGHT to .env — the key is never printed, so it cannot be lost
 * the same way.
 *
 *   npm run mint-agent-key
 *
 * Requires T3N_API_KEY + ORG_DID in the environment. Prints only the new
 * agent DID. Delete the first (keyless) agent afterwards:
 *   npx -p @terminal3/t3n-sdk t3n agent delete --org "$ORG_DID" <old-did>
 */
import { readFile, writeFile } from "node:fs/promises";
import { toBaseUnits } from "@terminal3/t3n-sdk";
import { loadConfig } from "../src/config.js";
import { connectLive } from "../src/t3n.js";

const ENV_PATH = new URL("../.env", import.meta.url);

async function main(): Promise<void> {
  const cfg = loadConfig();
  if (!cfg.orgDid) throw new Error("ORG_DID is not set — run setup-agent first");
  const session = await connectLive(cfg);
  console.log(`Connected as ${session.tenantDid} (${cfg.t3nEnv})`);

  const agent = await session.t3n.createAgent(cfg.orgDid, "SignalVault");
  const agentDid = agent.agentDid.value;
  const agentApiKey = (agent as { apiKey?: string }).apiKey ?? "";
  if (!agentApiKey) throw new Error("createAgent returned no apiKey — aborting before funding");
  await session.t3n.fundAgent(agentDid, toBaseUnits(5));
  console.log(`Created + funded agent ${agentDid} with 5 credits`);

  // Write the key straight to .env — never print it.
  const raw = await readFile(ENV_PATH, "utf8");
  const lines = raw
    .split("\n")
    .filter(
      (l) =>
        !l.startsWith("AGENT_DID=") &&
        !l.startsWith("AGENT_API_KEY=") &&
        !l.startsWith("# AGENT_API_KEY="),
    );
  lines.push(`AGENT_DID=${agentDid}`);
  lines.push(`AGENT_API_KEY=${agentApiKey}`);
  await writeFile(ENV_PATH, `${lines.join("\n").replace(/\n{3,}/g, "\n\n")}\n`);
  console.log("AGENT_DID + AGENT_API_KEY saved to .env (key not shown)");
}

void main().catch((err) => {
  console.error("mint-agent-key failed:", String((err as Error).message));
  process.exit(1);
});
