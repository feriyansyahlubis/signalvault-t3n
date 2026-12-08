/**
 * SignalVault app — the request listener + lazy init, shared by the
 * standalone server (`src/server.ts`, `npm start`) and the Netlify
 * Function (`netlify/functions/api.mts`).
 *
 * Why lazy: a serverless container cold-starts on every first request.
 * The standalone server connects to T3N and refreshes signals at boot;
 * the function instead initialises on demand, per route:
 * - signal routes (/api/signals, /api/history, /api/analytics,
 *   /api/demo-check) refresh the signal run only when it is missing or
 *   older than REFRESH_MS (single-flight, so concurrent cold-start
 *   requests share one refresh);
 * - /api/check connects to T3N lazily (the handshake is the slowest
 *   step, ~20s — it must not block the dashboard routes);
 * - /api/health never blocks on either.
 *
 * If live init fails, the app stays in LOCAL mode (demo profiles,
 * `local-demo`) instead of crashing — same contract as the standalone
 * server.
 */

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { IncomingMessage, ServerResponse } from "node:http";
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
let livePromise: Promise<LiveSession | null> | null = null;
let lastRun: SignalRun | null = null;
let lastPrices = new Map<string, number>();
let lastRefreshAt = 0;
let refreshPromise: Promise<void> | null = null;
let t3nUsage: AnalyticsSummary["t3n"] = null;
let t3nUsageAt = 0;
/** Demo-mode daily booking ledger, shared by everyone trying a demo
 *  profile (the profiles themselves are public and shared too). */
const demoLedger = new DailyRiskLedger();

async function refreshSignals(): Promise<void> {
  try {
    lastRun = await runSignals();
    lastPrices = new Map(lastRun.prices.map((p) => [p.pair, p.price]));
    lastRefreshAt = Date.now();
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

/** Refresh the signal run when missing or stale. Single-flight: concurrent
 *  callers share one in-flight refresh instead of hammering the feeds. */
export async function ensureSignals(): Promise<void> {
  if (lastRun && Date.now() - lastRefreshAt < REFRESH_MS) return;
  if (!refreshPromise) {
    refreshPromise = refreshSignals().finally(() => {
      refreshPromise = null;
    });
  }
  await refreshPromise;
}

/** Connect to T3N once and cache the session. Returns null (never throws)
 *  when live mode is unavailable — callers fall back to LOCAL behaviour. */
export async function ensureLive(): Promise<LiveSession | null> {
  if (live) return live;
  if (cfg.mode !== "live") return null;
  if (!livePromise) {
    livePromise = connectLive(cfg)
      .then((session) => {
        live = session;
        console.log(`[t3n] connected as ${session.tenantDid} (${cfg.t3nEnv})`);
        console.log(`[t3n] contract ${session.contractName} v${session.contractVersion}`);
        return session;
      })
      .catch((err) => {
        console.error(
          `[t3n] live connect failed (${String((err as Error).message)}) — staying in LOCAL mode`,
        );
        return null;
      })
      .finally(() => {
        livePromise = null;
      });
  }
  return livePromise;
}

/** Standalone-server ticker: refresh signals every REFRESH_MS. The
 *  Netlify Function does not use this — it refreshes lazily per request. */
export function startSignalRefreshLoop(): void {
  setInterval(() => void ensureSignals(), REFRESH_MS);
}

async function refreshT3nUsage(): Promise<void> {
  const session = await ensureLive();
  if (!session || !cfg.orgDid) return;
  if (Date.now() - t3nUsageAt < 10 * 60 * 1000 && t3nUsage) return;
  t3nUsage = await fetchT3nUsage(session, cfg.orgDid).then((u) => ({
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
  const liveSignals = (lastRun?.signals ?? []).filter(
    (s) => !s.expiresAt || new Date(s.expiresAt).getTime() > now,
  );
  return liveSignals.map((s) => ({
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

/**
 * The request listener. Works as a plain Node `http` listener
 * (`createServer(createRequestListener())`) and as a serverless-http
 * handler (Netlify Functions) — it only uses (req, res).
 */
export function createRequestListener(): (
  req: IncomingMessage,
  res: ServerResponse,
) => Promise<void> {
  return async (req, res) => {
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
        await ensureSignals();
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
        await ensureSignals();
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
        await ensureSignals();
        await refreshT3nUsage();
        const data = await loadAnalytics();
        sendJson(res, 200, summarise(data, live ? t3nUsage : null));
        return;
      }

      if (req.method === "POST" && pathname === "/api/demo-check") {
        await ensureSignals();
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
        const session = await ensureLive();
        if (!session || !cfg.agentApiKey) {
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
        const result = await agentCheck(session, cfg.agentApiKey, body.pii_did, rules, day);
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
  };
}
