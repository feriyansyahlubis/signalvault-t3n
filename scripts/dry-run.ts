/**
 * Dry run — no T3N credentials needed.
 * Fetches live prices, runs the signal engine, and checks every signal
 * against all three public demo profiles with the local mirror.
 * Usage: npm run dry-run
 */
import { DEMO_PROFILES } from "../src/config.js";
import { runSignals } from "../src/signals.js";
import { evaluateLocally, rulesForSignal } from "../src/risk.js";

async function main(): Promise<void> {
  const run = await runSignals();
  console.log(`\nSignalVault dry run — ${run.generatedAt}`);
  console.log(`mode: local (mirror checks only)${run.sample ? " — SAMPLE DATA, no live feed" : ""}`);
  if (run.failed.length) {
    for (const f of run.failed) console.log(`  !! ${f.pair}: ${f.error}`);
  }
  if (!run.signals.length) {
    console.log("No signals right now (all pairs NEUTRAL or below the score bar).");
    return;
  }
  for (const s of run.signals) {
    console.log(
      `\n${s.direction} ${s.pair}  score ${s.score}/10  entry ${s.entry}  SL ${s.sl.toFixed(2)}  TP1 ${s.tp1.toFixed(2)}  TP2 ${s.tp2.toFixed(2)}`,
    );
    console.log(
      `  24h ${((s.r24 ?? 0) * 100).toFixed(2)}%  6h ${((s.r6 ?? 0) * 100).toFixed(2)}%  stop ${(s.stopPct * 100).toFixed(2)}%  source: ${s.priceSource}`,
    );
    for (const [name, profile] of Object.entries(DEMO_PROFILES)) {
      const c = evaluateLocally(profile, rulesForSignal(s));
      const failing = Object.entries(c.answers)
        .filter(([, v]) => !v)
        .map(([k]) => k);
      console.log(
        `  [${name}] ${c.allPassed ? "APPROVED" : "BLOCKED" + (failing.length ? ` (${failing.join(", ")})` : "")}`,
      );
    }
  }
  console.log("\nDisclaimer: signals are a documented heuristic, not predictions. No profit is promised; never trade on them alone.");
}

void main();
