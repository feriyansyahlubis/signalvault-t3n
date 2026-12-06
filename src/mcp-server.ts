/**
 * SignalVault MCP server — use the agent from any MCP client (Claude Code,
 * Claude Desktop, Cursor, …) with no Terminal 3 account and no clone of
 * the repo's live mode: signals come from live public prices and risk
 * checks run against the public demo profiles with the local mirror,
 * exactly like the dashboard demo. Every result is labelled `local-demo`.
 *
 * Protocol: JSON-RPC 2.0 over stdio, one message per line (MCP
 * 2024-11-05 shape: initialize / notifications/initialized / ping /
 * tools/list / tools/call). No framework, no extra dependency.
 *
 *   npm run mcp
 *
 * MCP client config:
 *   { "mcpServers": { "signalvault": {
 *       "command": "npx",
 *       "args": ["tsx", "<repo>/src/mcp-server.ts"] } } }
 */

import { createInterface } from "node:readline";
import { DEMO_PROFILES, DEMO_PROFILE_NAMES } from "./config.js";
import { runSignals, type Signal } from "./signals.js";
import {
  DailyRiskLedger,
  evaluateLocally,
  rulesForSignal,
  type CheckedSignal,
} from "./risk.js";

const SERVER_INFO = { name: "signalvault", version: "0.2.0" };
const PROTOCOL_VERSION = "2024-11-05";

/** Demo-mode daily booking ledger (same shared-budget note as the dashboard). */
const ledger = new DailyRiskLedger();

type JsonRpcId = string | number | null;

interface RpcRequest {
  jsonrpc?: string;
  id?: JsonRpcId;
  method?: string;
  params?: Record<string, unknown>;
}

function send(payload: unknown): void {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

function result(id: JsonRpcId, value: unknown): void {
  send({ jsonrpc: "2.0", id, result: value });
}

function error(id: JsonRpcId, code: number, message: string): void {
  send({ jsonrpc: "2.0", id, error: { code, message } });
}

function profileOrThrow(params: Record<string, unknown>): {
  name: string;
  profile: (typeof DEMO_PROFILES)[string];
} {
  const name =
    typeof params.profile === "string" ? params.profile : "moderate";
  const profile = DEMO_PROFILES[name];
  if (!profile) {
    throw new Error(
      `unknown profile "${name}" (one of: ${DEMO_PROFILE_NAMES.join(", ")})`,
    );
  }
  return { name, profile };
}

function checked(signals: Signal[], profileName: string): CheckedSignal[] {
  const profile = DEMO_PROFILES[profileName] ?? DEMO_PROFILES.moderate;
  return signals.map((s) => ({
    ...s,
    check: evaluateLocally(profile, rulesForSignal(s), ledger, profileName),
    checkMode: "local-demo" as const,
  }));
}

const TOOLS = [
  {
    name: "get_signals",
    description:
      "Latest trading signals (BTC/ETH/SOL/XRP/ZEC + XAUUSD) from live public prices, each checked against a public demo risk profile with the local mirror (labelled local-demo — no TEE call).",
    inputSchema: {
      type: "object",
      properties: {
        profile: {
          type: "string",
          enum: DEMO_PROFILE_NAMES,
          description: "Demo risk profile to check against (default: moderate).",
        },
      },
    },
  },
  {
    name: "check_signal",
    description:
      "Check one pair's current signal against a demo risk profile (yes/no per rule). Pure check — books nothing.",
    inputSchema: {
      type: "object",
      properties: {
        profile: { type: "string", enum: DEMO_PROFILE_NAMES },
        pair: { type: "string", description: 'e.g. "BTCUSDT".' },
      },
      required: ["pair"],
    },
  },
  {
    name: "commit_signal",
    description:
      "Check one pair's current signal AND book its risk (1% of account) into the demo profile's daily budget when every rule passes. A rejected commit books nothing. Demo profiles share one daily budget.",
    inputSchema: {
      type: "object",
      properties: {
        profile: { type: "string", enum: DEMO_PROFILE_NAMES },
        pair: { type: "string", description: 'e.g. "BTCUSDT".' },
      },
      required: ["pair"],
    },
  },
];

function toolResultText(value: unknown): { content: { type: "text"; text: string }[] } {
  return { content: [{ type: "text", text: JSON.stringify(value, null, 2) }] };
}

async function callTool(
  name: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const { name: profileName, profile } = profileOrThrow(params);
  const run = await runSignals();
  if (name === "get_signals") {
    return toolResultText({
      mode: "local-demo",
      profile: profileName,
      sample: run.sample,
      generatedAt: run.generatedAt,
      failed: run.failed,
      signals: checked(run.signals, profileName),
    });
  }
  if (name !== "check_signal" && name !== "commit_signal") {
    throw new Error(`unknown tool "${name}"`);
  }
  const pair = typeof params.pair === "string" ? params.pair.toUpperCase() : "";
  const signal = run.signals.find((s) => s.pair === pair);
  if (!signal) {
    return toolResultText({
      error: `no current signal for pair ${pair || "?"}`,
      pairsWithSignals: run.signals.map((s) => s.pair),
      sample: run.sample,
    });
  }
  const commit = name === "commit_signal";
  const check = evaluateLocally(
    profile,
    rulesForSignal(signal, 0, null, commit ? signal.suggestedRiskPct : undefined),
    ledger,
    profileName,
  );
  return toolResultText({
    mode: "local-demo",
    pair: signal.pair,
    direction: signal.direction,
    score: signal.score,
    entry: signal.entry,
    sl: signal.sl,
    tp1: signal.tp1,
    tp2: signal.tp2,
    ...check,
    checkMode: "local-demo",
    profile: profileName,
    budgetNote:
      "Demo profiles share one daily budget — a commit spends it for everyone using the demo.",
  });
}

async function handle(req: RpcRequest): Promise<void> {
  const id: JsonRpcId = req.id ?? null;
  try {
    switch (req.method) {
      case "initialize":
        result(id, {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: SERVER_INFO,
        });
        return;
      case "notifications/initialized":
      case "notifications/cancelled":
        return; // notification — no reply
      case "ping":
        result(id, {});
        return;
      case "tools/list":
        result(id, { tools: TOOLS });
        return;
      case "tools/call": {
        const params = (req.params ?? {}) as Record<string, unknown>;
        if (typeof params.name !== "string") {
          error(id, -32602, 'tools/call needs a "name" string');
          return;
        }
        const args = (params.arguments ?? {}) as Record<string, unknown>;
        result(id, await callTool(params.name, args));
        return;
      }
      default:
        error(id, -32601, `method not found: ${req.method ?? "?"}`);
    }
  } catch (err) {
    error(id, -32602, String((err as Error).message));
  }
}

async function main(): Promise<void> {
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.trim()) continue;
    let req: RpcRequest;
    try {
      req = JSON.parse(line) as RpcRequest;
    } catch {
      error(null, -32700, "parse error: expected one JSON-RPC message per line");
      continue;
    }
    await handle(req);
  }
}

void main().catch((err) => {
  console.error("signalvault mcp server failed:", String((err as Error).message));
  process.exit(1);
});
