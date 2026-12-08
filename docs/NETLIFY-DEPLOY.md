# Deploy SignalVault ke Netlify (pola CMC yang sudah terbukti)

Status: adaptasi selesai + terverifikasi lokal (8 Des 2026). **Belum deploy
publik** — langkah di bawah butuh browser/login Netlify (manusia), ~10 menit.

## Yang sudah jadi di repo (commit: Netlify Functions adaptation)

- `src/app.ts` — listener + lazy init, dipakai bersama oleh `npm start`
  dan Netlify Function. Route sinyal refresh lazy (single-flight, cache
  15 mnt); handshake T3N lazy hanya di `/api/check` pertama.
- `netlify/functions/api.mts` — `serverless-http` membungkus listener yang
  sama. `SIGNALVAULT_DATA_DIR=/tmp/signalvault-data` (bundle read-only).
- `netlify.toml` — publish `dashboard/public`; `/api/*` →
  `/.netlify/functions/api/:splat`; SPA fallback `/index.html`.
  `@terminal3/t3n-sdk` di-`external_node_modules` supaya WASM loading-nya
  tetap jalan seperti di `tsx` lokal.
- `src/analytics.ts` — `DATA_DIR` dibaca lazy dari env
  `SIGNALVAULT_DATA_DIR`; persist best-effort (tidak pernah 500 request).
- `src/market.ts` — timeout fetch 12 dtk → 10 dtk (worst-case refresh
  ~21 dtk < batas proxy Netlify 26 dtk; pola yang sama dipakai CMC
  commit 734bc14).
- `scripts/test-netlify-function.ts` — mock invocation (bukan bagian
  `npm test`): health 200, signals 200 (live, non-sample, 8,9 dtk cold
  start via tsx — di Netlify yang ter-bundle akan lebih cepat),
  index 200.

Verifikasi 8 Des 2026 (lokal, sebelum deploy):
- `npm run verify` 7/7 PASS; `npm test` 29/29; `tsc --noEmit` bersih.
- Live check via server baru: `checkMode: "live-tee"`, allPassed true
  (2 check hari ini, ~30 kredit; sisa agen ≈ 470 kredit ≈ 31 check).
- `/api/analytics`: 7 total checks (5 tgl 7 Des + 2 tgl 8 Des),
  T3N 30d activity 10 / workflow executions 10.

## Cara deploy (browser, ~10 menit)

1. Buka https://app.netlify.com → login (akun yang sama dengan deploy CMC).
2. **Add new site → Import an existing project → GitHub** →
   pilih repo `feriyansyahlubis/signalvault-t3n` (branch `main`).
   - Build command: biarkan default dari `netlify.toml`
     (`echo Building Functions` — tidak ada build step).
   - Publish directory: `dashboard/public` (sudah di `netlify.toml`).
3. **Site settings → Environment variables** — tambahkan SEMUA ini
   (nilai dari `.env` lokal, JANGAN tulis di chat/repo):
   - `T3N_API_KEY`
   - `T3N_ENV` = `testnet`
   - `ORG_DID`
   - `AGENT_DID`
   - `AGENT_API_KEY`
   - `SIGNALVAULT_CONTRACT` (canonical `z:<tid>:risk-vault`)
   - `SIGNALVAULT_CONTRACT_VERSION` = `0.2.1`
4. **Deploys → Trigger deploy → Deploy site.**
5. Verifikasi URL `https://<site>.netlify.app`:
   - `/` → dashboard SignalVault tampil.
   - `/api/health` → `{"ok":true,"mode":"live","t3n":{"contract":"z:...:risk-vault",...}}`
   - `/api/signals?profile=moderate` → `mode:"live"`, `sample:false`.
   - `/api/analytics` → `t3n.activityCount30d` terisi.
   - Live check (1×, ~15 kredit): POST `/api/check` dengan
     `pii_did` + rules → `checkMode:"live-tee"`.
     JANGAN spam — tiap check ~15 kredit agen.
6. Catat URL final di `submission/SUBMISSION.md` + `docs/LAUNCH-PLAN.md`.

## Catatan operasional

- **Kredit agen**: tiap `check` live ~15 kredit. Saldo agen ≈ 470
  kredit (8 Des 2026) ≈ 31 check. Bila `/api/check` 403
  `insufficient_credit`, top-up agen dari saldo akun (20.000 test
  credits; 7 Des sudah top-up 500) — JANGAN kira kontraknya rusak.
  Top-up memakai cara yang sama seperti 7 Des (via T3N dashboard/CLI
  `fundAgent`); tanyakan user bila saldo akun menipis.
- **Analytics lokal reset**: di Netlify, `data/analytics.json` hidup di
  `/tmp` per container (tidak persisten). Angka traksi resmi = laporan
  usage T3N (`/api/analytics` → `t3n`), bukan file lokal.
- **Cold start**: request `/api/signals` pertama di container dingin
  ~9 dtk (refresh feed). Request hangat < 1 dtk. `/api/check` pertama
  lebih lambat (handshake T3N ~20 dtk) — normal.
- **Sinyal 0 bukan bug**: engine hanya publish bila momentum + skor
  lolos ambang. 8 Des 2026: 0 sinyal (XAUUSD ter-suppress: zone 7/10,
  stop 4,62% > 3%). Dashboard tetap jalan dengan data live.
- **Vercel (alternatif)**: konektor Vercel Muse BELUM terhubung
  (status `not_connected`, 8 Des 2026) + akun Vercel user sebelumnya
  gagal verifikasi SMS. Bila mau coba lagi: hubungkan via
  https://agent.meta.ai/connectors/connect/vercel lalu deploy dari
  repo yang sama — tapi Netlify adalah jalur utama karena sudah
  terbukti untuk CMC.

## Setelah live

- Tempel URL di postingan X + Telegram @terminal3developer (rencana
  LAUNCH-PLAN.md hari 13).
- Traction sprint 14–22 Des: posting sinyal harian + cek dashboard.
- Submit DoraHacks sebelum 24 Des 2026 22:59 WIB (lihat
  `submission/SUBMISSION.md`).
