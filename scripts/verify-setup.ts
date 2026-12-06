/**
 * Verify the local setup without touching T3N.
 * Checks: Node version, SDK import, contract artifact exists, price APIs
 * reachable, env vars present (without printing any secret values).
 * Usage: npm run verify-setup
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../src/config.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "  ok " : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) process.exitCode = 1;
}

async function main(): Promise<void> {
  console.log("SignalVault — setup verification\n");

  const major = Number(process.version.slice(1).split(".")[0]);
  check("node >= 20", major >= 20, process.version);

  try {
    const sdk = await import("@terminal3/t3n-sdk");
    const pkgPath = path.join(ROOT, "node_modules/@terminal3/t3n-sdk/package.json");
    const pkg = JSON.parse(await readFile(pkgPath, "utf8")) as { version: string };
    check("@terminal3/t3n-sdk imports", typeof sdk.T3nClient === "function", `v${pkg.version}`);
  } catch (err) {
    check("@terminal3/t3n-sdk imports", false, String((err as Error).message));
  }

  const wasm = path.join(ROOT, "contract/target/wasm32-wasip2/release/signalvault_risk_vault.wasm");
  check("contract WASM artifact", existsSync(wasm), existsSync(wasm) ? wasm : "run: npm run contract:build");

  const cfg = loadConfig();
  check("T3N_API_KEY set (live mode)", !!cfg.t3nApiKey, cfg.t3nApiKey ? "present (value hidden)" : "absent — server will run LOCAL");
  check("ORG_DID set", !!cfg.orgDid, cfg.orgDid ?? "absent — run: npm run setup-agent (after T3N_API_KEY)");
  check("AGENT_DID set", !!cfg.agentDid, cfg.agentDid ?? "absent");
  check("AGENT_API_KEY set", !!cfg.agentApiKey, cfg.agentApiKey ? "present (value hidden)" : "absent");
  check("SIGNALVAULT_CONTRACT set", !!cfg.contractName, cfg.contractName ?? "absent — run: npm run register-contract");

  for (const [name, url] of [
    ["CoinGecko", "https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd"],
    ["Bitget futures", "https://api.bitget.com/api/v2/mix/market/ticker?symbol=BTCUSDT&productType=USDT-FUTURES"],
    ["gold-api (XAU)", "https://api.gold-api.com/price/XAU"],
  ] as const) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 12_000);
      const res = await fetch(url, { signal: ctrl.signal });
      clearTimeout(t);
      check(`${name} reachable`, res.ok, `HTTP ${res.status}`);
    } catch (err) {
      check(`${name} reachable`, false, String((err as Error).message));
    }
  }

  console.log("\nDone. FAIL lines above are blockers for that piece only — LOCAL mode still works without T3N keys.");
}

void main();
