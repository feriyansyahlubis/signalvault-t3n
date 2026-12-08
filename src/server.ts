/**
 * SignalVault standalone server — `npm start`.
 *
 * Thin wrapper around src/app.ts: refreshes signals + connects to T3N at
 * boot, then serves the same request listener the Netlify Function uses.
 * The dashboard + JSON API contract lives in app.ts; this file only owns
 * the long-lived process concerns (boot order, the 15-minute ticker,
 * listening on PORT).
 */

import { createServer } from "node:http";
import { loadConfig } from "./config.js";
import {
  createRequestListener,
  ensureLive,
  ensureSignals,
  startSignalRefreshLoop,
} from "./app.js";

async function main(): Promise<void> {
  const cfg = loadConfig();
  await ensureSignals();
  startSignalRefreshLoop();

  if (cfg.mode === "live") {
    const live = await ensureLive();
    if (!live) {
      console.log("[t3n] live connect failed — staying in LOCAL mode");
    }
  } else {
    console.log("[t3n] LOCAL mode — set T3N_API_KEY to go live (see docs/SETUP-T3.md)");
  }

  const server = createServer(createRequestListener());
  server.listen(cfg.port, () => {
    console.log(`SignalVault listening on http://localhost:${cfg.port} (mode: ${cfg.mode})`);
  });
}

void main();
