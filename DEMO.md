# DEMO.md — demo video script (target ~2 minutes)

Submission requires a demo video. Record the live dashboard (screen
capture + voiceover, or TTS over the same shots). Keep every claim to what
the screen shows. Total: ~120 seconds.

## Shot list

| # | Time | Visual | Voiceover (EN, or ID with EN subtitles) |
|---|---|---|---|
| 1 | 0:00–0:15 | Dashboard home. Cursor over the headline. | "Traders want an agent that respects their risk limits — but nobody wants to hand their limits to a stranger. SignalVault fixes that with Terminal 3." |
| 2 | 0:15–0:35 | Click a signal card: LONG BTCUSDT, score 8/10, entry/SL/TP1/TP2. Switch profile conservative → moderate → aggressive; the verdict flips APPROVED / BLOCKED. | "Signals for BTC, ETH, SOL, XRP, ZEC and gold. Before you see one, it is checked against your risk profile — sealed inside a TEE contract. Conservative blocks it, aggressive approves it. The agent never sees your numbers." |
| 3 | 0:35–0:55 | Terminal: `npm run contract:test` (17 passed), `wasm-tools component wit` output showing the imports/exports. Briefly show `contract/src/logic.rs` rules. Then dashboard: click "Book it" on an approved signal — the daily budget drops; book until it refuses. | "The profile lives in a Rust contract compiled to a WASM component: store, check, forget. Check answers seven yes-no rules only — position size, leverage, pair, risk-reward, daily loss, open risk, and the daily budget. Booking a trade spends the budget inside the enclave — once it is spent, the enclave itself refuses the next trade." |
| 4 | 0:55–1:15 | Terminal: `curl POST /api/check` with a `did:t3n:` pii_did → JSON answers. Then the analytics section: total checks, unique DIDs, checks/day. | "In live mode the check runs inside the enclave, billed to the agent's own credits, and every call is counted here — unique DIDs, hashed, never stored raw. That's the traction Terminal 3 measures." |
| 5 | 1:15–1:40 | Click "Share to X" — the pre-filled tweet with @terminal3io. Then the repo on GitHub. | "Every signal is one click from X, tagging @terminal3io. Free to use, no signup, no wallet. The code is open on GitHub." |
| 6 | 1:40–2:00 | Dashboard home again, disclaimer line visible. | "SignalVault: signals you can trust to respect your limits — because the limits never leave the enclave. Built on Terminal 3." |

## Production notes

- Record at 1080p, 30 fps. Zoom the browser to 125% so cards are readable.
- Use REAL live data if the server is in live mode; if a shot uses the
  sample fallback, the SAMPLE badge is visible on screen — say so out loud
  ("sample data while the feed is down") rather than hiding it.
- Do not claim any accuracy, win rate, or profit. The script above makes
  none.
- Upload to YouTube (unlisted is fine) and put the link in the DoraHacks
  BUIDL + this README.
- If recording with TTS: keep sentences short; the timings above assume
  ~150 words/minute.
