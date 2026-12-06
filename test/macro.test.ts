import test from "node:test";
import assert from "node:assert/strict";
import { scoreGoldSentiment, type MacroSnapshot } from "../src/macro.js";

function snap(p: Partial<MacroSnapshot>): MacroSnapshot {
  return {
    dxy: 105,
    dxyChgPct: 0,
    us10y: 5.0,
    us10yChgPp: 0,
    vix: 20,
    spxChgPct: 0,
    source: "test",
    fetchedAt: "2026-12-07T00:00:00.000Z",
    ...p,
  };
}

test("all bullish factors -> +3 BULLISH", () => {
  const s = scoreGoldSentiment(snap({ dxyChgPct: -0.4, us10yChgPp: -0.05, vix: 28, spxChgPct: -1.2 }));
  assert.equal(s.score, 4);
  assert.equal(s.bias, "BULLISH");
  assert.equal(s.factors.length, 4);
});

test("all bearish factors -> -3 BEARISH", () => {
  const s = scoreGoldSentiment(snap({ dxyChgPct: 0.5, us10yChgPp: 0.06, vix: 12 }));
  assert.equal(s.score, -3);
  assert.equal(s.bias, "BEARISH");
});

test("tiny moves are ignored (dead band)", () => {
  const s = scoreGoldSentiment(snap({ dxyChgPct: 0.05, us10yChgPp: 0.01, vix: 20, spxChgPct: -0.2 }));
  assert.equal(s.score, 0);
  assert.equal(s.bias, "NEUTRAL");
});

test("SPX up is NOT scored bearish (liquidity expansion is ambiguous)", () => {
  const s = scoreGoldSentiment(snap({ spxChgPct: 2.0 }));
  assert.equal(s.score, 0);
});

test("score +1 is NEUTRAL, not BULLISH", () => {
  const s = scoreGoldSentiment(snap({ dxyChgPct: -0.3 }));
  assert.equal(s.score, 1);
  assert.equal(s.bias, "NEUTRAL");
});
