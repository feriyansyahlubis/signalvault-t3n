/**
 * Manual verification for the Netlify Function entry point — NOT part of
 * `npm test` (it hits live price feeds).
 *
 * Simulates Netlify invoking netlify/functions/api.mts with mock events:
 * GET /api/health (no init), GET /api/signals (lazy signal refresh),
 * GET / (static dashboard — answered by the listener when run locally;
 * on Netlify the CDN serves public/ before the function is hit).
 *
 * Run:  set -a; source .env; set +a; npx tsx scripts/test-netlify-function.ts
 * Expects: health 200 { ok:true }, signals 200 with live (non-sample)
 * data, static 200 HTML. Does NOT call POST /api/check (that burns ~15
 * agent credits per call; live-tee is verified separately via the
 * standalone server).
 */
import { handler } from "../netlify/functions/api.mjs";

function event(method: string, path: string) {
  return {
    httpMethod: method,
    path,
    headers: { accept: "application/json" },
    queryStringParameters: null,
    multiValueQueryStringParameters: null,
    body: null,
    isBase64Encoded: false,
  };
}

async function main(): Promise<void> {
  const health = (await handler(event("GET", "/api/health"), {} as never)) as {
    statusCode: number;
    body: string;
  };
  console.log("health:", health.statusCode, health.body.slice(0, 300));
  if (health.statusCode !== 200) throw new Error("health failed");

  const t0 = Date.now();
  const signals = (await handler(event("GET", "/api/signals"), {} as never)) as {
    statusCode: number;
    body: string;
  };
  const parsed = JSON.parse(signals.body) as { sample?: boolean; signals?: unknown[] };
  console.log(
    `signals: ${signals.statusCode} in ${Date.now() - t0}ms sample=${parsed.sample} count=${parsed.signals?.length}`,
  );
  if (signals.statusCode !== 200) throw new Error("signals failed");
  if (parsed.sample) throw new Error("signals served SAMPLE data — live feed unreachable");

  const index = (await handler(event("GET", "/"), {} as never)) as {
    statusCode: number;
    body: string;
  };
  console.log("index:", index.statusCode, `html bytes=${index.body.length}`);
  if (index.statusCode !== 200 || !index.body.includes("SignalVault")) {
    throw new Error("static index failed");
  }

  console.log("NETLIFY FUNCTION MOCK: ALL OK");
}

main().catch((err) => {
  console.error("NETLIFY FUNCTION MOCK: FAILED —", String((err as Error).message));
  process.exit(1);
});
