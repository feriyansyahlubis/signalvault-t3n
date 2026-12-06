/**
 * SignalVault server — public dashboard + JSON API. No framework, plain
 * Node `http`, so the whole app is one `tsx src/server.ts`.
 *
 * Modes:
 * - LOCAL (no T3N_API_KEY): signals from live public prices; risk checks
 *   run against public demo profiles with the in-process mirror and are
 *   labelled `local-demo`. No TEE call is made.
 * - LIVE (T3N_API_KEY set): same public signals, plus POST /api/check
 *   answers from the TEE contract via the agent's own key, and the
 *   analytics endpoint merges T3N usage-report counts.
 *
 * Routes:
 *   GET  /                  dashboard (static)
 *   GET  /api/health       { ok, mode, t3n, time }
 *   GET  /api/signals?profile=moderate
 *                          latest signals + demo-profile approval (mirror)
 *   GET  /api/history?limit=30
 *                          archived signals + outcome vs latest live price
 *   POST /api/demo-check   { profile, pair, commit? } — record one demo check
 *   POST /api/check        { pii_did, rules, day? } — LIVE only, TEE check
 *   GET  /api/analytics    traction summary (local + T3N when live)
 *   GET  /api/profiles     the three public demo profiles
 */

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEMO_PROFILES,
  DEMO_PROFILE_NAMES,
  loadConfig,
} from "./config.js";
import { runSignals, type SignalRun } from "./signals.js";
import {
  DailyRiskLedger,
  evaluateLocally,
  rulesForSignal,
  todayUtc,
  type CheckedSignal,
} from "./risk.js";
import {
  hashDid,
  loadAnalytics,
  outcomeFor,
  recordCheck,
  recordSignalRun,
  recordSignals,
  summarise,
  type AnalyticsSummary,
} from "./analytics.js";
import { agentCheck, connectLive, fetchT3nUsage, type LiveSession } from "./t3n.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "..", "dashboard", "public");
const REFRESH_MS = 15 * 60 * 1000;

const cfg = loadConfig();
let live: LiveSession | null = null;
let lastRun: SignalRun | null = null;
let lastPrices = new Map<string, number>();
let t3nUsage: AnalyticsSummary["t3n"] = null;
let t3nUsageAt = 0;
/** Demo-mode daily booking ledger, shared by everyone trying a demo
 *  profile (the profiles themselves are public and shared too). */
const demoLedger = new DailyRiskLedger();

async function refreshSignals(): Promise<void> {
  try {
    lastRun = await runSignals();
    lastPrices = new Map(lastRun.prices.map((p) => [p.pair, p.price]));
    await recordSignalRun(lastRun.signals.length);
    await recordSignals(lastRun.signals);
    console.log(
      `[signals] ${lastRun.signals.length} signal(s)` +
        (lastRun.sample ? " (SAMPLE DATA — no live feed)" : "") +
        (lastRun.failed.length
          ? `; failed: ${lastRun.failed.map((f) => f.pair).join(", ")}`
          : ""),
    );
  } catch (err) {
    console.error("[signals] refresh failed:", String((err as Error).message));
  }
}

async function refreshT3nUsage(): Promise<void> {
  if (!live || !cfg.orgDid) return;
  if (Date.now() - t3nUsageAt < 10 * 60 * 1000 && t3nUsage) return;
  t3nUsage = await fetchT3nUsage(live, cfg.orgDid).then((u) => ({
    activityCount30d: u.activityCount30d,
    workflowExecutions30d: u.workflowExecutions30d,
  }));
  t3nUsageAt = Date.now();
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(text),
    "cache-control": "no-store",
  });
  res.end(text);
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString("utf8");
  if (!text) return {};
  return JSON.parse(text) as unknown;
}

function checkedSignals(profileName: string): CheckedSignal[] {
  const profile = DEMO_PROFILES[profileName] ?? DEMO_PROFILES.moderate;
  const now = Date.now();
  // XAU signals expire 1h after generation (room rule) — drop stale ones.
  const live = (lastRun?.signals ?? []).filter(
    (s) => !s.expiresAt || new Date(s.expiresAt).getTime() > now,
  );
  return live.map((s) => ({
    ...s,
    check: evaluateLocally(profile, rulesForSignal(s)),
    checkMode: "local-demo" as const,
  }));
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", "http://localhost");
    const pathname = url.pathname;

    if (req.method === "GET" && pathname === "/api/health") {
      sendJson(res, 200, {
        ok: true,
        mode: cfg.mode,
        t3n: live
          ? { tenantDid: live.tenantDid, contract: live.contractName, env: cfg.t3nEnv }
          : null,
        signalsAt: lastRun?.generatedAt ?? null,
        time: new Date().toISOString(),
      });
      return;
    }

    if (req.method === "GET" && pathname === "/api/profiles") {
      sendJson(res, 200, { profiles: DEMO_PROFILES, names: DEMO_PROFILE_NAMES });
      return;
    }

    if (req.method === "GET" && pathname === "/api/signals") {
      const profile = url.searchParams.get("profile") || "moderate";
      sendJson(res, 200, {
        mode: cfg.mode,
        profile,
        sample: lastRun?.sample ?? false,
        generatedAt: lastRun?.generatedAt ?? null,
        failed: lastRun?.failed ?? [],
        suppressed: lastRun?.suppressed ?? [],
        whale: lastRun?.whale ?? null,
        macro: lastRun?.macro ?? null,
        signals: checkedSignals(profile),
      });
      return;
    }

    if (req.method === "GET" && pathname === "/api/history") {
      const limit = Math.min(
        100,
        Math.max(1, Number(url.searchParams.get("limit") || 30) || 30),
      );
      const data = await loadAnalytics();
      const rows = data.history.slice(-limit).reverse().map((h) => ({
        ...h,
        currentPrice: lastPrices.get(h.pair) ?? null,
        outcome: outcomeFor(h, lastPrices.get(h.pair) ?? null),
      }));
      sendJson(res, 200, {
        history: rows,
        outcomeNote:
          "Outcome is the latest live price vs this signal's entry — an observation, not a backtest or win rate.",
      });
      return;
    }

    if (req.method === "GET" && pathname === "/api/analytics") {
      await refreshT3nUsage();
      const data = await loadAnalytics();
      sendJson(res, 200, summarise(data, live ? t3nUsage : null));
      return;
    }

    if (req.method === "POST" && pathname === "/api/demo-check") {
      const body = (await readBody(req)) as { profile?: string; pair?: string; commit?: boolean };
      const profileName = body.profile || "moderate";
      const profile = DEMO_PROFILES[profileName] ?? DEMO_PROFILES.moderate;
      const signal = (lastRun?.signals ?? []).find((s) => s.pair === body.pair);
      if (!signal) {
        sendJson(res, 404, { error: `no current signal for pair ${body.pair ?? "?"}` });
        return;
      }
      // commit=true turns the check into a booking against the demo
      // profile's daily budget (shared by everyone trying the demo).
      const check = evaluateLocally(
        profile,
        rulesForSignal(signal, 0, null, body.commit ? signal.suggestedRiskPct : undefined),
        demoLedger,
        profileName,
      );
      await recordCheck({
        didHash: `demo:${profileName}`,
        pair: signal.pair,
        passed: check.allPassed,
        mode: "local-demo",
        demo: true,
      });
      sendJson(res, 200, {
        ...check,
        checkMode: "local-demo",
        pair: signal.pair,
        profile: profileName,
        budgetNote:
          "Demo profiles share one daily budget — booking a trade spends it for everyone trying the demo.",
      });
      return;
    }

    if (req.method === "POST" && pathname === "/api/check") {
      if (!live || !cfg.agentApiKey) {
        sendJson(res, 503, {
          error:
            "live TEE check unavailable: server is in LOCAL mode (no T3N_API_KEY / AGENT_API_KEY). " +
            "Use the demo profiles on /api/signals instead.",
        });
        return;
      }
      const body = (await readBody(req)) as { pii_did?: string; rules?: Record<string, unknown>; day?: string };
      if (typeof body.pii_did !== "string" || !body.pii_did.startsWith("did:t3n:")) {
        sendJson(res, 400, { error: "body.pii_did must be a did:t3n:... DID" });
        return;
      }
      if (!body.rules || typeof body.rules !== "object") {
        sendJson(res, 400, { error: "body.rules must be an object, e.g. { position_pct, leverage, pair, risk_reward }" });
        return;
      }
      const rules = body.rules as unknown as Parameters<typeof agentCheck>[3];
      const day = typeof body.day === "string" ? body.day : todayUtc();
      const result = await agentCheck(live, cfg.agentApiKey, body.pii_did, rules, day);
      const pair = typeof (body.rules as { pair?: unknown }).pair === "string"
        ? String((body.rules as { pair: string }).pair)
        : "unknown";
      await recordCheck({
        didHash: hashDid(body.pii_did),
        pair,
        passed: result.allPassed,
        mode: "live-tee",
      });
      sendJson(res, 200, { ...result, checkMode: "live-tee" });
      return;
    }

    // Static dashboard.
    if (req.method === "GET") {
      const file = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
      const safe = path.normalize(file).replace(/^(\.\.[/\\])+/, "");
      const full = path.join(PUBLIC_DIR, safe);
      if (!full.startsWith(PUBLIC_DIR)) {
        res.writeHead(403);
        res.end("forbidden");
        return;
      }
      try {
        const data = await readFile(full);
        const ext = path.extname(full);
        res.writeHead(200, { "content-type": MIME[ext] ?? "application/octet-stream" });
        res.end(data);
      } catch {
        res.writeHead(404);
        res.end("not found");
      }
      return;
    }

    res.writeHead(405);
    res.end("method not allowed");
  } catch (err) {
    console.error(err);
    sendJson(res, 500, { error: String((err as Error).message) });
  }
});

async function main(): Promise<void> {
  await refreshSignals();
  setInterval(() => void refreshSignals(), REFRESH_MS);

  if (cfg.mode === "live") {
    try {
      live = await connectLive(cfg);
      console.log(`[t3n] connected as ${live.tenantDid} (${cfg.t3nEnv})`);
      console.log(`[t3n] contract ${live.contractName} v${live.contractVersion}`);
      if (cfg.orgDid) await refreshT3nUsage();
    } catch (err) {
      console.error(`[t3n] live connect failed (${String((err as Error).message)}) — staying in LOCAL mode`);
      live = null;
    }
  } else {
    console.log("[t3n] LOCAL mode — set T3N_API_KEY to go live (see docs/SETUP-T3.md)");
  }

  server.listen(cfg.port, () => {
    console.log(`SignalVault listening on http://localhost:${cfg.port} (mode: ${live ? "live" : "local"})`);
  });
}

void main();
