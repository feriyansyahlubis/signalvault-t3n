import test from "node:test";
import assert from "node:assert/strict";
import { classifyWhaleBias, whaleScoreDelta } from "../src/whale.js";

test("strong net outflow -> BUY strength 2", () => {
  const r = classifyWhaleBias(-14_471_095_294, 81_464_553_092);
  assert.equal(r.bias, "BUY");
  assert.equal(r.strength, 2);
  assert.ok(Math.abs((r.ratio ?? 0) - -0.1777) < 0.001);
});

test("small net outflow -> BUY strength 1", () => {
  assert.deepEqual(classifyWhaleBias(-2_000_000_000, 80_000_000_000).bias, "BUY");
  assert.equal(classifyWhaleBias(-2_000_000_000, 80_000_000_000).strength, 1);
});

test("near-zero flow -> NEUTRAL", () => {
  assert.equal(classifyWhaleBias(100_000_000, 80_000_000_000).bias, "NEUTRAL");
  assert.equal(classifyWhaleBias(-100_000_000, 80_000_000_000).strength, 0);
});

test("net inflow -> SELL, strong above 5% of TVL", () => {
  assert.equal(classifyWhaleBias(2_000_000_000, 80_000_000_000).bias, "SELL");
  assert.equal(classifyWhaleBias(2_000_000_000, 80_000_000_000).strength, 1);
  assert.equal(classifyWhaleBias(5_000_000_000, 80_000_000_000).strength, 2);
});

test("missing data fails closed to NEUTRAL", () => {
  assert.equal(classifyWhaleBias(null, 80_000_000_000).bias, "NEUTRAL");
  assert.equal(classifyWhaleBias(1_000_000, null).ratio, null);
  assert.equal(classifyWhaleBias(1_000_000, 0).bias, "NEUTRAL");
});

test("whaleScoreDelta: agree +1, oppose -1, neutral 0", () => {
  assert.equal(whaleScoreDelta("BUY", "LONG"), 1);
  assert.equal(whaleScoreDelta("BUY", "SHORT"), -1);
  assert.equal(whaleScoreDelta("SELL", "SHORT"), 1);
  assert.equal(whaleScoreDelta("SELL", "LONG"), -1);
  assert.equal(whaleScoreDelta("NEUTRAL", "LONG"), 0);
});
