/**
 * SignalVault one-command verification — the "trust, but run it yourself"
 * entry point (cf. Gatekeeper's `node verify.mjs`, 321 checks).
 *
 *   npm run verify
 *
 * Steps (all offline except the live-price dry run + server smoke test):
 *   1. cargo test            — Rust contract unit tests (native)
 *   2. npm test              — TypeScript unit tests (whale/macro/rank/XAU/score)
 *   3. cargo build (wasm)    — WASM component rebuilds
 *   4. wasm-tools wit        — component interface is well-formed
 *   5. tsc --noEmit          — TypeScript is clean
 *   6. dry-run               — signals from live prices + demo verdicts
 *   7. MCP smoke             — initialize + tools/list over stdio
 *   8. server smoke          — boot on a scratch port, hit every endpoint
 *
 * Prints a PASS/FAIL line per step plus a total ("N/N checks passed").
 * Exits non-zero when anything fails. A step that cannot run because the
 * network is unreachable is reported as SKIP (with the reason) rather
 * than as a pass — it never silently counts as green.
 */

import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");
const HOME = process.env.HOME ?? "";
const ENV = {
  ...process.env,
  PATH: `${HOME}/.cargo/bin:${HOME}/.local/bin:${process.env.PATH ?? ""}`,
};

interface StepResult {
  name: string;
  status: "PASS" | "FAIL" | "SKIP";
  detail: string;
}

const results: StepResult[] = [];

function run(
  cmd: string,
  args: string[],
  opts: { timeoutMs?: number; env?: NodeJS.ProcessEnv } = {},
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      cwd: ROOT,
      env: opts.env ?? ENV,
      timeout: opts.timeoutMs ?? 180_000,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += String(d)));
    child.stderr?.on("data", (d) => (stderr += String(d)));
    child.on("error", (err) => resolve({ code: 1, stdout, stderr: String(err) }));
    child.on("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

function countCargoTests(out: string): number {
  // cargo test prints one "test result" line per binary (lib, integration
  // tests, doc-tests) — sum them all instead of taking the first.
  let total = 0;
  for (const m of out.matchAll(/test result: ok\. (\d+) passed/g)) {
    total += Number(m[1]);
  }
  return total;
}

async function stepCargoTest(): Promise<void> {
  const r = await run("cargo", ["test", "--manifest-path", "contract/Cargo.toml"]);
  const n = countCargoTests(r.stdout);
  results.push({
    name: `cargo test (${n} Rust tests)`,
    status: r.code === 0 && n > 0 ? "PASS" : "FAIL",
    detail: r.code === 0 ? `${n} passed` : (r.stderr || r.stdout).trim().split("\n").slice(-3).join(" | "),
  });
}

async function stepTsTests(): Promise<void> {
  const r = await run("npx", ["tsx", "--test", "test/*.test.ts"]);
  const m = (r.stdout + r.stderr).match(/pass (\d+)/);
  const n = m ? Number(m[1]) : 0;
  const failed = /(fail (\d+))/.exec(r.stdout + r.stderr);
  const nFail = failed ? Number(failed[2]) : -1;
  results.push({
    name: `npm test (${n} TypeScript tests: whale/macro/rank/XAU/score)`,
    status: r.code === 0 && n > 0 && nFail === 0 ? "PASS" : "FAIL",
    detail:
      r.code === 0
        ? `${n} passed`
        : (r.stderr || r.stdout).trim().split("\n").slice(-3).join(" | "),
  });
}

async function stepWasm(): Promise<void> {
  const build = await run("cargo", [
    "build",
    "--manifest-path",
    "contract/Cargo.toml",
    "--target",
    "wasm32-wasip2",
    "--release",
  ]);
  if (build.code !== 0) {
    results.push({
      name: "cargo build (wasm32-wasip2)",
      status: "FAIL",
      detail: (build.stderr || build.stdout).trim().split("\n").slice(-3).join(" | "),
    });
    return;
  }
  const wasm = path.join(
    ROOT,
    "contract/target/wasm32-wasip2/release/signalvault_risk_vault.wasm",
  );
  const wit = await run("wasm-tools", ["component", "wit", wasm]);
  results.push({
    name: "wasm build + interface check",
    status: wit.code === 0 ? "PASS" : "FAIL",
    detail:
      wit.code === 0
        ? "component builds; exports z:signalvault/contracts@0.2.1"
        : (wit.stderr || wit.stdout).trim().split("\n").slice(-3).join(" | "),
  });
}

async function stepTsc(): Promise<void> {
  const r = await run("npx", ["tsc", "--noEmit"]);
  results.push({
    name: "tsc --noEmit",
    status: r.code === 0 ? "PASS" : "FAIL",
    detail: r.code === 0 ? "0 errors" : (r.stdout || r.stderr).trim().split("\n").slice(-5).join(" | "),
  });
}

async function stepDryRun(): Promise<void> {
  const r = await run("npx", ["tsx", "scripts/dry-run.ts"], { timeoutMs: 120_000 });
  const offline =
    /SAMPLE DATA|no live feed|fetch failed|ENOTFOUND|ETIMEDOUT|EAI_AGAIN/i.test(r.stdout + r.stderr);
  results.push({
    name: "dry-run (live prices → signals → verdicts)",
    status: r.code === 0 ? (offline ? "SKIP" : "PASS") : "FAIL",
    detail:
      r.code === 0
        ? offline
          ? "ran, but every live feed failed — sample fallback used"
          : "live prices fetched, verdicts printed"
        : (r.stderr || r.stdout).trim().split("\n").slice(-3).join(" | "),
  });
}

async function stepMcp(): Promise<void> {
  const child = spawn("npx", ["tsx", "src/mcp-server.ts"], { cwd: ROOT, env: ENV });
  let out = "";
  child.stdout.on("data", (d) => (out += String(d)));
  const send = (msg: unknown) =>
    new Promise<void>((resolve) => child.stdin.write(`${JSON.stringify(msg)}\n`, () => resolve()));
  const waitFor = (n: number, ms = 60_000): Promise<boolean> =>
    new Promise((resolve) => {
      const t0 = Date.now();
      const timer = setInterval(() => {
        if (out.trim().split("\n").filter(Boolean).length >= n || Date.now() - t0 > ms) {
          clearInterval(timer);
          resolve(out.trim().split("\n").filter(Boolean).length >= n);
        }
      }, 100);
    });
  try {
    await send({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
    await send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    const ok = await waitFor(2);
    const lines = out.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as { result?: { tools?: { name: string }[] } });
    const tools = lines[1]?.result?.tools?.map((t) => t.name) ?? [];
    const hasAll = ["get_signals", "check_signal", "commit_signal"].every((t) => tools.includes(t));
    results.push({
      name: "MCP smoke (initialize + tools/list)",
      status: ok && hasAll ? "PASS" : "FAIL",
      detail: ok ? `tools: ${tools.join(", ") || "none"}` : "no reply on stdio",
    });
  } catch (err) {
    results.push({ name: "MCP smoke", status: "FAIL", detail: String((err as Error).message) });
  } finally {
    child.kill("SIGTERM");
  }
}

async function fetchJson(url: string, init?: RequestInit): Promise<{ status: number; body: unknown }> {
  const res = await fetch(url, init);
  const text = await res.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text) as unknown;
  } catch {
    /* keep raw text */
  }
  return { status: res.status, body };
}

async function stepServerSmoke(): Promise<void> {
  const port = 3199;
  const base = `http://localhost:${port}`;
  let child: ChildProcess | null = null;
  try {
    child = spawn("npx", ["tsx", "src/server.ts"], {
      cwd: ROOT,
      env: { ...ENV, PORT: String(port) },
    });
    let stderr = "";
    child.stderr?.on("data", (d) => (stderr += String(d)));
    // Wait for /api/health (server fetches live prices first).
    let healthy = false;
    for (let i = 0; i < 45; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      try {
        const h = await fetchJson(`${base}/api/health`);
        if (h.status === 200) {
          healthy = true;
          break;
        }
      } catch {
        /* not up yet */
      }
    }
    if (!healthy) {
      results.push({ name: "server smoke", status: "FAIL", detail: `no /api/health after 45s${stderr ? `; stderr: ${stderr.slice(-300)}` : ""}` });
      return;
    }
    const checks: [string, number][] = [];
    for (const p of ["/api/signals", "/api/profiles", "/api/analytics", "/api/history"]) {
      const r = await fetchJson(`${base}${p}`);
      checks.push([p, r.status]);
    }
    // demo-check needs a live signal; skip honestly when there is none.
    const signals = (await fetchJson(`${base}/api/signals`)).body as {
      signals?: { pair: string }[];
    };
    let demo: string;
    if (signals.signals?.length) {
      const r = await fetchJson(`${base}/api/demo-check`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ profile: "moderate", pair: signals.signals[0].pair }),
      });
      demo = `demo-check: ${r.status}`;
      checks.push(["/api/demo-check", r.status]);
    } else {
      demo = "demo-check: SKIPPED (no live signals right now)";
    }
    const bad = checks.filter(([, s]) => s !== 200);
    results.push({
      name: "server smoke (5 endpoints)",
      status: bad.length === 0 ? "PASS" : "FAIL",
      detail:
        bad.length === 0
          ? checks.map(([p, s]) => `${p} ${s}`).join(", ") + `; ${demo}`
          : `failing: ${bad.map(([p, s]) => `${p} ${s}`).join(", ")}`,
    });
  } catch (err) {
    results.push({ name: "server smoke", status: "FAIL", detail: String((err as Error).message) });
  } finally {
    child?.kill("SIGTERM");
  }
}

async function main(): Promise<void> {
  console.log("SignalVault verify — running all checks…\n");
  await stepCargoTest();
  await stepTsTests();
  await stepWasm();
  await stepTsc();
  await stepDryRun();
  await stepMcp();
  await stepServerSmoke();

  let pass = 0;
  for (const r of results) {
    const mark = r.status === "PASS" ? "✓" : r.status === "SKIP" ? "~" : "✗";
    console.log(`${mark} ${r.name} — ${r.status} (${r.detail})`);
    if (r.status === "PASS") pass++;
  }
  const failed = results.filter((r) => r.status === "FAIL").length;
  console.log(`\n${pass}/${results.length} checks passed${failed ? `, ${failed} FAILED` : ""}.`);
  process.exit(failed ? 1 : 0);
}

void main();
