import test from "node:test";
import assert from "node:assert/strict";
import { rankScoreDelta, type TokenRankInfo } from "../src/rank.js";

function info(p: Partial<TokenRankInfo>): TokenRankInfo {
  return {
    pair: "SOLUSDT",
    rank: null,
    buyVol24h: null,
    sellVol24h: null,
    netInflowUsd: null,
    source: "test",
    ...p,
  };
}

test("top-10 trending + buys beat sells confirms LONG", () => {
  assert.equal(rankScoreDelta(info({ rank: 3, buyVol24h: 60, sellVol24h: 40 }), "LONG"), 1);
});

test("top-10 trending + sells beat buys confirms SHORT", () => {
  assert.equal(rankScoreDelta(info({ rank: 3, buyVol24h: 40, sellVol24h: 60 }), "SHORT"), 1);
});

test("distribution against the signal penalises it", () => {
  assert.equal(rankScoreDelta(info({ rank: 3, buyVol24h: 40, sellVol24h: 60 }), "LONG"), -1);
  assert.equal(rankScoreDelta(info({ rank: 3, buyVol24h: 60, sellVol24h: 40 }), "SHORT"), -1);
});

test("rank outside top 10 gives no confirmation bonus", () => {
  assert.equal(rankScoreDelta(info({ rank: 15, buyVol24h: 60, sellVol24h: 40 }), "LONG"), 0);
});

test("small sell excess (under 10%) is noise, not a penalty", () => {
  assert.equal(rankScoreDelta(info({ rank: 3, buyVol24h: 100, sellVol24h: 105 }), "LONG"), 0);
});

test("no rank data -> no adjustment", () => {
  assert.equal(rankScoreDelta(null, "LONG"), 0);
  assert.equal(rankScoreDelta(info({}), "LONG"), 0);
});
