/**
 * Register the compiled risk-vault contract on T3N and create its private
 * map. Requires T3N_API_KEY in the environment.
 *
 *   npm run contract:build   # first, so the .wasm exists
 *   npm run register-contract
 *
 * Prints the numeric contract_id — T3N returns it ONLY here. Save it
 * somewhere safe (it is needed if the map ACL ever has to be moved).
 * Usage: npm run register-contract [-- --wasm <path>] [-- --version <x>]
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../src/config.js";
import { connectLive, registerContract } from "../src/t3n.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");

async function main(): Promise<void> {
  const cfg = loadConfig();
  const args = process.argv.slice(2);
  const wasmArg = args.indexOf("--wasm");
  const versionArg = args.indexOf("--version");
  const wasmPath =
    wasmArg >= 0
      ? path.resolve(args[wasmArg + 1])
      : path.join(ROOT, "contract/target/wasm32-wasip2/release/signalvault_risk_vault.wasm");
  if (versionArg >= 0) cfg.contractVersion = args[versionArg + 1];

  console.log(`Registering ${cfg.contractVersion} from ${wasmPath} ...`);
  const session = await connectLive(cfg);
  console.log(`Connected as ${session.tenantDid} (${cfg.t3nEnv})`);
  const { contractId, contractName } = await registerContract(session, wasmPath);
  console.log("\n--- SAVE THESE (do not commit) ---");
  console.log(`SIGNALVAULT_CONTRACT=${contractName}`);
  console.log(`SIGNALVAULT_CONTRACT_VERSION=${cfg.contractVersion}`);
  console.log(`SIGNALVAULT_CONTRACT_ID=${contractId}`);
}

void main().catch((err) => {
  console.error("register-contract failed:", String((err as Error).message));
  process.exit(1);
});
