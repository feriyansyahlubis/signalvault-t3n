import test from "node:test";
import assert from "node:assert/strict";
import { applyScoreAdjustments } from "../src/signals.js";

test("no adjustments -> base score unchanged", () => {
  assert.deepEqual(applyScoreAdjustments(7, []), { score: 7, applied: [] });
});

test("confirmations add up, with audit trail", () => {
  const r = applyScoreAdjustments(7, [
    { label: "whale BUY", delta: 1 },
    { label: "rank", delta: 1 },
  ]);
  assert.equal(r.score, 9);
  assert.deepEqual(r.applied, ["whale BUY +1", "rank +1"]);
});

test("opposing confirmations subtract", () => {
  const r = applyScoreAdjustments(7, [{ label: "whale SELL", delta: -1 }]);
  assert.equal(r.score, 6);
});

test("score clamps at 10 and at 0", () => {
  assert.equal(applyScoreAdjustments(10, [{ label: "x", delta: 1 }]).score, 10);
  assert.equal(applyScoreAdjustments(0, [{ label: "x", delta: -1 }]).score, 0);
});

test("zero deltas are not recorded", () => {
  assert.deepEqual(applyScoreAdjustments(7, [{ label: "whale NEUTRAL", delta: 0 }]), {
    score: 7,
    applied: [],
  });
});
