/**
 * Analytics store — the public traction proof.
 *
 * Every risk check the agent runs is recorded here as ONE row:
 * a SHA-256 hash of the caller's DID (never the DID itself), the pair,
 * pass/fail, mode (live-tee / local-demo) and day. The dashboard shows
 * totals, unique-DID counts, checks per day and per-pair breakdowns.
 *
 * In LIVE mode the server additionally pulls the organisation's T3N usage
 * report (`getOrgActivityCountForWindow` /
 * `getOrgWorkflowExecutionsForWindow`) and surfaces those numbers
 * alongside the local counters, labelled with their source. T3N counts
 * are the authoritative traction metric for the grant (credits consumed
 * across unique DIDs); the local store is the always-on fallback.
 */

import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export interface CheckRow {
  didHash: string; // sha256(did) — the DID itself is never stored
  pair: string;
  passed: boolean;
  mode: "live-tee" | "local-demo";
  day: string; // YYYY-MM-DD (UTC)
  at: string; // ISO timestamp
  /** Demo-profile click (no real DID) — excluded from unique-DID counts. */
  demo?: boolean;
}

export interface AnalyticsData {
  checks: CheckRow[];
  signalsGenerated: { day: string; count: number }[];
  updatedAt: string;
}

export interface AnalyticsSummary {
  totalChecks: number;
  uniqueDids: number;
  uniqueDidsLive: number;
  /** Demo-profile clicks (local mirror, no real DID) — never counted as users. */
  demoChecks: number;
  checksToday: number;
  checksByDay: { day: string; count: number }[];
  checksByPair: { pair: string; count: number }[];
  lastCheckAt: string | null;
  signalsGeneratedTotal: number;
  /** T3N-reported counts, when live (null in local mode). */
  t3n: { activityCount30d: number | null; workflowExecutions30d: number | null } | null;
}

const DATA_DIR = path.join(process.cwd(), "data");
const DATA_FILE = path.join(DATA_DIR, "analytics.json");
const MAX_ROWS = 10_000;

export function hashDid(did: string): string {
  return createHash("sha256").update(did).digest("hex").slice(0, 16);
}

function empty(): AnalyticsData {
  return { checks: [], signalsGenerated: [], updatedAt: new Date().toISOString() };
}

export async function loadAnalytics(): Promise<AnalyticsData> {
  try {
    const raw = await readFile(DATA_FILE, "utf8");
    const data = JSON.parse(raw) as AnalyticsData;
    if (!Array.isArray(data.checks)) return empty();
    return data;
  } catch {
    return empty();
  }
}

async function save(data: AnalyticsData): Promise<void> {
  await mkdir(DATA_DIR, { recursive: true });
  data.updatedAt = new Date().toISOString();
  await writeFile(DATA_FILE, JSON.stringify(data, null, 2), "utf8");
}

export async function recordCheck(row: Omit<CheckRow, "day" | "at">): Promise<void> {
  const data = await loadAnalytics();
  const now = new Date();
  data.checks.push({
    ...row,
    day: now.toISOString().slice(0, 10),
    at: now.toISOString(),
  });
  if (data.checks.length > MAX_ROWS) data.checks.splice(0, data.checks.length - MAX_ROWS);
  await save(data);
}

export async function recordSignalRun(count: number): Promise<void> {
  const data = await loadAnalytics();
  const day = new Date().toISOString().slice(0, 10);
  const row = data.signalsGenerated.find((r) => r.day === day);
  if (row) row.count += count;
  else data.signalsGenerated.push({ day, count });
  await save(data);
}

function dayKey(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function summarise(data: AnalyticsData, t3n: AnalyticsSummary["t3n"]): AnalyticsSummary {
  const today = dayKey(new Date());
  const real = data.checks.filter((c) => !c.demo);
  const demoChecks = data.checks.length - real.length;
  const dids = new Set(real.map((c) => c.didHash));
  const liveDids = new Set(real.filter((c) => c.mode === "live-tee").map((c) => c.didHash));

  const byDay = new Map<string, number>();
  for (const c of real) byDay.set(c.day, (byDay.get(c.day) ?? 0) + 1);
  const checksByDay = [...byDay.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-14)
    .map(([day, count]) => ({ day, count }));

  const byPair = new Map<string, number>();
  for (const c of real) byPair.set(c.pair, (byPair.get(c.pair) ?? 0) + 1);
  const checksByPair = [...byPair.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([pair, count]) => ({ pair, count }));

  return {
    totalChecks: real.length,
    uniqueDids: dids.size,
    uniqueDidsLive: liveDids.size,
    demoChecks,
    checksToday: byDay.get(today) ?? 0,
    checksByDay,
    checksByPair,
    lastCheckAt: real.length ? real[real.length - 1].at : null,
    signalsGeneratedTotal: data.signalsGenerated.reduce((s, r) => s + r.count, 0),
    t3n,
  };
}
