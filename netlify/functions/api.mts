/**
 * netlify/functions/api.mts — Netlify Functions entry point.
 *
 * NOTE: .mts (not .ts) so Netlify's esbuild bundler emits an ES module.
 * As .ts it emitted CJS, and require() of the ESM-only @terminal3/t3n-sdk
 * crashed the function with ERR_REQUIRE_ESM (seen live 8 Dec 2026).
 *
 * Wraps the same request listener the standalone server uses
 * (src/app.ts) with serverless-http, so every /api/* route runs as a
 * Netlify Function. The static dashboard is served from dashboard/public
 * by Netlify's CDN (see netlify.toml); this function only answers /api/*.
 *
 * Environment: the function reads its config from process.env, exactly
 * like `npm start` — SIGNALVAULT_DATA_DIR points analytics at /tmp
 * (the function bundle dir is read-only), and the T3N secrets
 * (T3N_API_KEY, ORG_DID, AGENT_DID, AGENT_API_KEY,
 * SIGNALVAULT_CONTRACT*) are set ONLY via the Netlify UI/CLI, never in
 * this repo. Without them the function still serves the dashboard in
 * LOCAL mode (demo profiles, `local-demo`).
 *
 * Cold starts: signal routes refresh lazily (single-flight, 15-min
 * cache); the T3N handshake happens lazily on the first /api/check only,
 * so it never blocks the dashboard. Worst-case signal refresh ≈ 21s,
 * inside Netlify's 26s proxy rewrite timeout (see market.ts).
 */
import serverless from "serverless-http";
import { createRequestListener } from "../../src/app.js";

process.env.SIGNALVAULT_DATA_DIR ??= "/tmp/signalvault-data";

export const handler = serverless(createRequestListener());
