/**
 * Dry run — no T3N credentials needed.
 * Fetches live prices, runs the signal engine, and checks every signal
 * against all three public demo profiles with the local mirror.
 * Usage: npm run dry-run
 */
import { DEMO_PROFILES } from "../src/config.js";
import { runSignals, SAMPLE_SNAPSHOT, type Signal } from "../src/signals.js";
import { scoreGoldSentiment } from "../src/macro.js";
import { DailyRiskLedger, evaluateLocally, rulesForSignal } from "../src/risk.js";

/** Synthetic demo signal from the labelled sample snapshot — used ONLY
 *  for the commit demo when no live signal exists. Never a live price. */
function syntheticSignal(): Signal {
  const s = SAMPLE_SNAPSHOT[0];
  const risk = s.price * 0.012;
  return {
    id: `${s.pair}-synthetic-demo`,
    pair: s.pair,
    direction: "LONG",
    score: 8,
    entry: s.price,
    sl: s.price - risk,
    tp1: s.price + 1.5 * risk,
    tp2: s.price + 2.5 * risk,
    rr: 1.5,
    suggestedRiskPct: 1.0,
    suggestedLeverage: 3,
    r24: s.r24,
    r6: s.r6,
    stopPct: 0.012,
    sample: true,
    priceSource: "synthetic demo signal (sample snapshot — not a live price)",
    bitgetPrice: null,
    generatedAt: new Date().toISOString(),
    reasons: ["synthetic demo signal — exercises the commit path only"],
  };
}

async function main(): Promise<void> {
  const run = await runSignals();
  console.log(`\nSignalVault dry run — ${run.generatedAt}`);
  console.log(`mode: local (mirror checks only)${run.sample ? " — SAMPLE DATA, no live feed" : ""}`);
  console.log(
    `whale: ${run.whale.bias} (strength ${run.whale.strength}, binance 24h net ` +
      `${run.whale.ratio === null ? "n/a" : `${(run.whale.ratio * 100).toFixed(1)}% of TVL`} — ${run.whale.source})`,
  );
  if (run.macro) {
    const s = scoreGoldSentiment(run.macro);
    console.log(
      `gold macro: ${s.bias} (${s.score}) — DXY ${run.macro.dxyChgPct.toFixed(2)}%, ` +
        `US10Y ${run.macro.us10yChgPp.toFixed(2)}pp, VIX ${run.macro.vix.toFixed(1)}, ` +
        `SPX ${run.macro.spxChgPct.toFixed(2)}%`,
    );
    for (const f of s.factors) console.log(`  · ${f}`);
  } else {
    console.log("gold macro: unavailable — XAU runs technicals-only with bar 8");
  }
  if (run.failed.length) {
    for (const f of run.failed) console.log(`  !! ${f.pair}: ${f.error}`);
  }
  if (run.suppressed.length) {
    for (const s of run.suppressed) console.log(`  -- suppressed ${s.pair}: ${s.reason}`);
  }
  if (!run.signals.length) {
    console.log("No signals right now (all pairs NEUTRAL, below the score bar, or suppressed).");
  }
  for (const s of run.signals) {
    console.log(
      `\n${s.direction} ${s.pair}  score ${s.score}/10  entry ${s.entry}  SL ${s.sl.toFixed(2)}  TP1 ${s.tp1.toFixed(2)}  TP2 ${s.tp2.toFixed(2)}`,
    );
    console.log(
      `  24h ${((s.r24 ?? 0) * 100).toFixed(2)}%  6h ${((s.r6 ?? 0) * 100).toFixed(2)}%  stop ${(s.stopPct * 100).toFixed(2)}%  source: ${s.priceSource}`,
    );
    if (s.zoneScore !== undefined) console.log(`  SMC zone ${s.zoneScore}/10${s.macroBias ? ` · macro ${s.macroBias}` : ""}${s.expiresAt ? ` · expires ${s.expiresAt}` : ""}`);
    if (s.whaleBias !== undefined) console.log(`  whale ${s.whaleBias}${s.rankPosition ? ` · solana trending #${s.rankPosition}` : ""}`);
    for (const r of s.reasons) console.log(`  · ${r}`);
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

  // Daily-risk commit demo (v0.2.0): book the first signal's size over
  // and over against the moderate profile's daily budget until the
  // budget refuses one — a refused commit books nothing. When no live
  // signal exists, a clearly-labelled SYNTHETIC signal is used so the
  // commit path is still exercised.
  const first: Signal | undefined =
    run.signals[0] ?? syntheticSignal();
  if (first) {
    const ledger = new DailyRiskLedger();
    const profile = DEMO_PROFILES.moderate;
    console.log(
      `\nDaily-budget commit demo — moderate profile, budget ${profile.max_daily_risk_pct}%/day, trade size ${first.suggestedRiskPct}% (${first.pair})${run.signals[0] ? "" : " [SYNTHETIC signal — no live signal right now]"}:`,
    );
    for (let i = 1; i <= 12; i++) {
      const c = evaluateLocally(
        profile,
        rulesForSignal(first, 0, null, first.suggestedRiskPct),
        ledger,
        "moderate",
      );
      console.log(
        `  commit #${i}: ${c.answers.daily_risk ? "BOOKED" : "REFUSED (budget)"} — remaining ${c.dailyRiskRemaining?.toFixed(1) ?? "?"}%`,
      );
      if (!c.answers.daily_risk) break;
    }
  }
  console.log("\nDisclaimer: signals are a documented heuristic, not predictions. No profit is promised; never trade on them alone.");
}

void main();
