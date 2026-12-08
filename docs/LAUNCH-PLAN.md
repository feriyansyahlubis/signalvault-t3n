# Launch plan — 7 Dec → 24 Dec 2026 (deadline 23:59 WIB)

**Status 8 Des 2026 17:26 WIB:** DEPLOY PUBLIK LIVE + terverifikasi —
https://signalvault-t3n.netlify.app (site Netlify
1c491184-52e4-47aa-834e-2d6f8e7a60a4, deploy 6b17da0b6f2c460d6f34e619);
`/api/health` mode live; `/api/signals` live sample false; 1 live check
via URL publik `checkMode:"live-tee"` allPassed true. Agen T3N baru
did:t3n:74b3b66b159d7998edab970028d369880f9f1072, saldo ≈ 490 kredit
(≈ 32 check). Paket submit draft di `submission/SUBMISSION.md` —
submit menunggu keputusan parent. Detail deploy:
`docs/NETLIFY-DEPLOY-BRIEF-2026-12-08.md`.

Scoring is **Traction 80% + Visibility 20%**, no jury, no demo day. The
winner is the most-used solution. This plan is built around that single
fact: **launch fast, then distribute every day.**

## Timeline

| Day | Date | What |
|---|---|---|
| 1 | 7 Des | Build (this repo) + verify: contract tests 17/17, TS tests 29/29, WASM builds, dry-run works, dashboard serves, MCP serves. `npm run verify` 7/7. |
| 2 | 8 Des | **Human blockers**: claim T3 key + credits (work email), create org + agent, fund agent, register contract, go LIVE. |
| 3–5 | 9–11 Des | Harden live: real `store` + grant + `check` end-to-end; fix whatever breaks; deploy publicly (Vercel — free). |
| 6 | 12 Des | Record demo video (~2 min, see DEMO.md), submit BUIDL to DoraHacks early (repo + video) so traction is recorded. |
| 7 | 13 Des | **LAUNCH**: public post on X tagging @terminal3io + Telegram @terminal3developer; push to Ruang Sinyal Crypto + existing channels. |
| 8–16 | 14–22 Des | Traction sprint (below). |
| 17 | 23–24 Des | Freeze: final traction screenshots (dashboard + T3N usage report), final repo + video, submit before 24 Des 23:59 WIB. |

## Traction sprint (daily, 14–22 Des)

Every day, without exception:

1. **Post the day's signals on X** (1–2 posts): the best-approved signal
   card + a blocked one (blocked cards are the interesting story — "the
   vault said no"). Tag `@terminal3io` every time; they amplify.
2. **Drop the dashboard link** in Ruang Sinyal Crypto + any trading group
   the team already runs. One click, no signup, no wallet — that is the
   whole point of the demo profiles.
3. **Answer in Telegram @terminal3developer**: ask one real technical
   question or share one real observation per day (visibility is also
   counted by participation, not just posts).
4. **Check the dashboard**: unique DIDs, checks/day, T3N 30d activity.
   If a day is flat, the distribution failed that day — say so and fix
   the post, don't wait.

Weekly: a short "week in SignalVault" post (checks, top pair, funniest
block) + a score card image.

## What counts (and what doesn't)

- **Counts**: unique DIDs that ran a TEE `check` + T3N credits consumed
  (from the org usage report). Demo-profile clicks are shown separately
  and never counted as users.
- **Doesn't count**: page views, bot traffic, our own test DIDs, or any
  sybil trick. Don't fake DIDs — the criteria say "unique DIDs" and "real
  users", and the organisers check.
- **Visibility**: X impressions/engagement on posts tagging @terminal3io,
  following @terminal3io, activity in the developer Telegram group.

## Deployment (free)

- **Dashboard + API: Netlify (PRIMARY, 8 Des 2026)** — adaptasi selesai
  (lihat `docs/NETLIFY-DEPLOY.md`): `netlify/functions/api.mts` membungkus
  listener yang sama dengan `npm start` via serverless-http, publish
  `dashboard/public`. Deploy dari GitHub via UI Netlify + 7 env var T3N
  (langkah persis di NETLIFY-DEPLOY.md). Pola yang sama dengan CMC
  (commit 734bc14), yang sudah LIVE di Netlify Free.
- **Vercel (ALTERNATIF, TERBLOKIR)**: konektor Vercel Muse belum
  terhubung (8 Des 2026) + akun Vercel user pernah gagal verifikasi SMS.
  Bila mau coba: https://agent.meta.ai/connectors/connect/vercel —
  tapi Netlify adalah jalur utama.
- **Contract**: sudah terdaftar di T3N testnet (v0.2.1, id 1252);
  dashboard bicara ke kontrak lewat agent key.

## Risks

- **Distribution is the risk, not the code.** A good tool nobody opens
  scores zero. If the daily posting slips, the sprint fails — protect
  the 30 minutes a day it takes.
- **Competitors are live since late Nov** (EscrowLens contract 1150,
  Gatekeeper contract 749). They have a head start; SignalVault's edge
  is a bigger audience (traders, not infra buyers) and daily repeat use.
- **T3N key/org steps need the human** (day 2). If they slip, launch
  slips a day for every day they slip — do them first, before polishing.
