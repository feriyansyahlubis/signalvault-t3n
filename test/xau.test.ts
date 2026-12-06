import test from "node:test";
import assert from "node:assert/strict";
import {
  analyseXau,
  guardingEvent,
  isKillZone,
  type GoldCandle,
  type NewsEvent,
} from "../src/xau.js";

/** 30 steady up-trend hourly candles: close 3700 -> 3729, range +/-2. */
function uptrendCandles(): GoldCandle[] {
  const out: GoldCandle[] = [];
  for (let i = 0; i < 30; i++) {
    const close = 3700 + i * 1.0;
    out.push({ ts: 1_700_000_000_000 + i * 3_600_000, open: close - 0.5, high: close + 2, low: close - 2, close, volume: 1000 });
  }
  return out;
}

function flatCandles(): GoldCandle[] {
  const out: GoldCandle[] = [];
  for (let i = 0; i < 30; i++) {
    out.push({ ts: 1_700_000_000_000 + i * 3_600_000, open: 3750, high: 3752, low: 3748, close: 3750, volume: 1000 });
  }
  return out;
}

test("kill zones are London 14-17 and NY 19-22 WIB", () => {
  assert.equal(isKillZone(new Date("2026-12-07T14:30:00+07:00")), true);
  assert.equal(isKillZone(new Date("2026-12-07T16:59:00+07:00")), true);
  assert.equal(isKillZone(new Date("2026-12-07T19:30:00+07:00")), true);
  assert.equal(isKillZone(new Date("2026-12-07T10:00:00+07:00")), false);
  assert.equal(isKillZone(new Date("2026-12-07T17:00:00+07:00")), false);
  assert.equal(isKillZone(new Date("2026-12-07T23:00:00+07:00")), false);
});

test("news guard blocks the 2h window before an event", () => {
  const events: NewsEvent[] = [{ event: "FOMC decision", at: "2026-12-10T02:00:00+07:00", impact: "high" }];
  assert.equal(guardingEvent(new Date("2026-12-10T00:30:00+07:00"), events)?.event, "FOMC decision");
  assert.equal(guardingEvent(new Date("2026-12-09T23:59:00+07:00"), events), null);
  assert.equal(guardingEvent(new Date("2026-12-10T02:00:00+07:00"), events), null);
});

test("uptrend + fresh swing low -> LONG draft with SL = swing - 17", () => {
  const now = new Date("2026-12-07T15:00:00+07:00"); // London kill zone
  const { draft, reasons } = analyseXau(uptrendCandles(), 3730, now, [], null, null);
  assert.ok(draft, `expected a draft, got: ${reasons.join("; ")}`);
  assert.equal(draft.direction, "LONG");
  assert.ok(draft.zoneScore >= 7, `zone ${draft.zoneScore}`);
  // Swing low (futures 3698) + spot offset (+1) = 3699; SL = 3699 - 17.
  assert.equal(draft.sl, 3682);
  assert.equal(draft.tp1, 3730 + 1.5 * 48);
  assert.equal(draft.tp2, 3730 + 2.5 * 48);
  assert.equal(draft.expiresAt, new Date(now.getTime() + 60 * 60 * 1000).toISOString());
  assert.ok(draft.reasons.length > 0);
});

test("flat market -> no direction, no draft", () => {
  const { draft } = analyseXau(flatCandles(), 3750, new Date("2026-12-07T15:00:00+07:00"), [], null, null);
  assert.equal(draft, null);
});

test("strong macro against the technical direction vetoes the signal", () => {
  const now = new Date("2026-12-07T15:00:00+07:00");
  const { draft, reasons } = analyseXau(uptrendCandles(), 3730, now, [], "BEARISH", -2);
  assert.equal(draft, null);
  assert.ok(reasons.some((r) => r.includes("macro veto")));
});

test("news guard suppresses even a valid setup", () => {
  const now = new Date("2026-12-10T00:30:00+07:00");
  const events: NewsEvent[] = [{ event: "FOMC decision", at: "2026-12-10T02:00:00+07:00", impact: "high" }];
  const { draft, reasons } = analyseXau(uptrendCandles(), 3730, now, events, null, null);
  assert.equal(draft, null);
  assert.ok(reasons.some((r) => r.includes("news guard")));
});

test("too few candles fails closed", () => {
  const { draft } = analyseXau(uptrendCandles().slice(0, 10), 3730, new Date("2026-12-07T15:00:00+07:00"), [], null, null);
  assert.equal(draft, null);
});
