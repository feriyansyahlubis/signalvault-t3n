# BRIEF DEPLOY NETLIFY — SignalVault (Terminal 3)

Disiapkan 8 Des 2026 ~16:22 WIB oleh koordinator deploy. Untuk parent agent:
jalankan langkah browser di bawah lewat browser task (subagent TIDAK bisa
membuka browser). Panduan lengkap: docs/NETLIFY-DEPLOY.md di repo lokal.

## Status pra-deploy (terverifikasi koordinator, 8 Des 2026 ~16:22 WIB)

- Repo lokal: ~/workspace/garapan-rekomendasi/dorahacks/terminal-3/build/
- Git: HEAD 54cf7e8 "Adapt to Netlify Functions (serverless-http)", sama
  dengan remote, working tree BERSIH.
- npm test: 29/29 PASS. tsc --noEmit: bersih (exit 0).
- .env lokal: 7/7 variabel hadir (T3N_API_KEY, T3N_ENV, ORG_DID, AGENT_DID,
  AGENT_API_KEY, SIGNALVAULT_CONTRACT, SIGNALVAULT_CONTRACT_VERSION).
  .env ter-git-ignore — JANGAN commit.
- Kontrak v0.2.1 id 1252 sudah live (terverifikasi sebelumnya).
- Saldo kredit agen terakhir tercatat ~470 (8 Des pagi) ≈ 31 check;
  tiap live check ~15 kredit. JANGAN spam check.

## Langkah browser (untuk browser task)

1. Buka https://app.netlify.com → login (akun yang sama dengan deploy CMC).
   Bila login butuh kode/OTP dari user, laporkan ke parent — jangan minta
   password di chat.
2. Add new site → Import an existing project → GitHub →
   repo `feriyansyahlubis/signalvault-t3n`, branch `main`.
   - Build command: biarkan default dari netlify.toml
     (`echo Building Functions`).
   - Publish directory: `dashboard/public` (sudah di netlify.toml).
3. Site settings → Environment variables — tambahkan 7 variabel ini.
   NILAI dibaca dari file .env lokal di atas (browser agent membaca file
   itu langsung; nilai secret TIDAK BOLEH ditulis ke output/log/chat):
   - T3N_API_KEY (dari .env)
   - T3N_ENV = testnet
   - ORG_DID (dari .env)
   - AGENT_DID (dari .env)
   - AGENT_API_KEY (dari .env)
   - SIGNALVAULT_CONTRACT (dari .env, bentuk kanonis z:<tid>:risk-vault)
   - SIGNALVAULT_CONTRACT_VERSION = 0.2.1
4. Deploys → Trigger deploy → Deploy site. Tunggu sampai deploy selesai.
5. Catat URL final, misal https://<site>.netlify.app.

## Verifikasi pasca-deploy (wajib, di URL publik)

- `/` → dashboard SignalVault tampil.
- `/api/health` → 200, `{"ok":true,"mode":"live",...}`.
- `/api/signals?profile=moderate` → `mode:"live"`, `sample:false`.
- `/api/analytics` → `t3n.activityCount30d` terisi.
- Live check SATU KALI saja (~15 kredit): POST `/api/check` dengan
  `pii_did` + rules → `checkMode:"live-tee"`, allPassed true.
  Bila 403 `insufficient_credit` = kredit habis, BUKAN kontrak rusak
  (top-up dari saldo akun 20.000 test credits; tanya user bila menipis).
- Catat URL final di `submission/SUBMISSION.md` + `docs/LAUNCH-PLAN.md`.

## Batasan

- Jangan upgrade berbayar apa pun. Jangan submit DoraHacks — deploy saja.
- Jangan tulis nilai secret ke output, log, commit, atau chat.
- Cold start: /api/signals pertama ~9 dtk, /api/check pertama ~20 dtk
  (handshake T3N) — normal. Sinyal 0 bukan bug (ambang momentum).

## Update 2026-12-08 ~17:00 WIB — jalur CLI (pengganti import browser)
- Import browser mentok di env var rahasia (nilai selalu teredaksi saat dikirim ke browser). User setuju jalur CLI.
- verify-setup: 11/11 OK (T3N_API_KEY + ORG_DID masih valid).
- AGENT_API_KEY lama tidak dapat dipulihkan (dok T3N: key agen hanya ditampilkan sekali). Mint agen baru via `npm run mint-agent-key`:
  - Agen baru DID did:t3n:74b3b66b159d7998edab970028d369880f9f1072 (ganti dari did:t3n:cdcfd6af632766df67c198218624fb114c4b0291), didanai 5 + 500 = 505 kredit. Agen lama TIDAK dihapus.
  - .env diperbarui (AGENT_DID + AGENT_API_KEY baru, nilai tidak pernah dicetak). Backup .env lama di /tmp/.env-signalvault-backup-20261208.
- `npm run verify`: 7/7 PASS (cargo 17, npm 29, wasm, tsc, dry-run, MCP, server smoke).
- Netlify CLI 27.23.1 terinstal global (/usr/bin/netlify). `netlify login` gagal EPERM di ~/.config/netlify (chown di overlay/userns) — SOLUSI: XDG_CONFIG_HOME=/tmp/nc + NO_UPDATE_NOTIFIER=1 untuk semua perintah netlify.
- `netlify login` sedang menunggu otorisasi (PID 55817, log /tmp/netlify-login2.log). URL otorisasi ada di laporan ke parent.
- Lanjutan setelah otorisasi: `netlify link` ke site signalvault-t3n (sudah dibuat via import browser — JANGAN buat site duplikat), `netlify env:import` dari .env, `netlify deploy --prod`, lalu verifikasi /api/health mode live + 1x POST /api/check.

## Update 2026-12-08 ~17:08 WIB — otorisasi CLI SALAH TIM, BERHENTI
- Otorisasi browser berhasil ("Authorization granted to Netlify CLI", akun feriyansyahlubis@gmail.com, tim "feriyansyahlubis's team", 17:07-17:08 WIB). Proses `netlify login` selesai sendiri.
- `netlify status`: Feriyansyah Lubis / feriyansyahlubis@gmail.com, tim "feriyansyahlubis's team". Token tersimpan di /tmp/nc/netlify/config.json (XDG_CONFIG_HOME=/tmp/nc wajib untuk semua perintah netlify).
- `netlify sites:list` + `netlify api listSites` → **[] (nol site)**. Akun/tim ini TIDAK melihat site signalvault-t3n — dan tidak melihat site CMC (cmc-momentum-whale-radar) yang juga seharusnya ada.
- Kesimpulan: otorisasi CLI jatuh ke akun/tim Netlify yang SALAH (tim "feriyansyahlubis", akun GitHub baru yang dibuat saat import browser) — BUKAN tim "FERIYANSYAH AFANDI LUBIS" (akun deploy CMC) tempat import signalvault-t3n berjalan. Per instruksi: BERHENTI, JANGAN buat site duplikat, laporkan ke parent.
- Yang dibutuhkan dari parent/user: otorisasi ulang `netlify login` dengan akun Netlify yang benar (akun deploy CMC, tim "FERIYANSYAH AFANDI LUBIS"), atau konfirmasi cara memindahkan site ke tim ini. `netlify login` ulang akan menimpa token di /tmp/nc — aman, tidak menyentuh .env atau agen T3N.
- Status deploy: BELUM link, BELUM env:import, BELUM deploy. .env (7 var, agen baru did:t3n:74b3b66b159d7998edab970028d369880f9f1072, 505 kredit) utuh dan belum dipakai.

## Update 2026-12-08 ~17:12 WIB — otorisasi CLI TIM BENAR, tapi site signalvault-t3n TIDAK ADA, BERHENTI
- Otorisasi ulang di CLOUD browser berhasil 17:10 WIB: "Authorization granted to Netlify CLI", akun feriyansyahlubis2000@gmail.com, tim "FERIYANSYAH AFANDI LUBIS's team" (Free) — akun deploy CMC yang benar. Proses `netlify login` (PID 7823) selesai sendiri; log /tmp/netlify-login3.log: "You are now logged into your Netlify account!"
- `netlify status` (XDG_CONFIG_HOME=/tmp/nc): FERIYANSYAH AFANDI LUBIS / feriyansyahlubis2000@gmail.com, tim "FERIYANSYAH AFANDI LUBIS's team". Token di /tmp/nc/netlify/config.json.
- `netlify sites:list` + `netlify api listSites` → **hanya 1 site: cmc-momentum-whale-radar** (a61c0d24-0198-4f3d-bcfa-8b5dde835094, akun tim yang benar). `netlify api getSite signalvault-t3n` → **404 Not Found**.
- Kesimpulan: site signalvault-t3n TIDAK PERNAH terbentuk — import browser hanya sampai halaman setup (URL sudah dialokasikan di UI) dan mentok di env var SEBELUM "Start building" diklik, jadi tidak ada site di API. Ini BUKAN masalah tim salah lagi; tim sudah benar.
- Per instruksi langkah 1: BERHENTI, JANGAN buat site duplikat, laporkan ke parent. Langkah 2–5 (link, env:import, deploy, verifikasi) BELUM dikerjakan.
- Opsi untuk parent: (a) otorisasi pembuatan site baru via CLI (`netlify sites:create --name signalvault-t3n` atau `netlify deploy` dari repo — site benar-benar belum ada, jadi ini bukan duplikat; nama kemungkinan masih bebas, tapi perlu konfirmasi karena import browser mungkin masih menahan nama); (b) selesaikan import browser yang masih terbuka; (c) cek dashboard Netlify apakah ada draf/pending site. Keputusan ada di parent.
- Status deploy: BELUM link, BELUM env:import, BELUM deploy. .env utuh 7 var, agen baru did:t3n:74b3b66b159d7998edab970028d369880f9f1072, 505 kredit, belum dipakai.

## Update 2026-12-08 ~17:27 WIB — DEPLOY LIVE, SEMUA VERIFIKASI LOLOS ✅
- Parent mengotorisasi pembuatan site baru via CLI (bukan duplikat — site memang belum ada).
- `netlify sites:create --name signalvault-t3n` → site **1c491184-52e4-47aa-834e-2d6f8e7a60a4**, URL **https://signalvault-t3n.netlify.app**, langsung ter-link. Tim: FERIYANSYAH AFANDI LUBIS (feriyansyahlubis2000@gmail.com).
- `netlify env:import .env` → **9 var** ter-import (7 yang direncanakan + SIGNALVAULT_CONTRACT_ID=1252 + PORT=3000, keduanya sudah ada di .env). Terverifikasi `netlify env:list --json` = 9 key. PERINGATAN: output `env:import` mencetak nilai secret ke stdout — jangan simpan log itu; nilai secret tetap tidak ditulis di laporan mana pun.
- **Blokir 1 — SSO login:** site baru lahir dengan `sso_login:true` (beda dari CMC: false) → semua path 401 + redirect login Netlify. Perbaikan: `netlify api updateSite {sso_login:false}` → diverifikasi false. Homepage langsung 200.
- **Blokir 2 — ERR_REQUIRE_ESM:** `/api/*` crash: bundler esbuild mengemas function sebagai CJS, `require()` SDK ESM-only gagal. Rename `api.ts` → `api.mts` TIDAK mengubah output (tetap CJS, terbukti dari isi bundle `api.js:1861`). Perbaikan: `node_bundler = "nft"` di netlify.toml — nft menelusur + menyalin file, bundle murni ESM (0 `require(`, `package.json` type module ikut, file wasm SDK ikut). Mock lokal `scripts/test-netlify-function.ts` (import diperbarui ke `api.mjs`): health 200 mode live, signals 200 sample=false, index 200 — ALL OK. tsc bersih.
- Deploy akhir: `netlify deploy --prod --skip-functions-cache` → deploy **6b17da0b6f2c460d6f34e619** live di https://signalvault-t3n.netlify.app.
- **Verifikasi live (17:21–17:26 WIB, semua lolos):**
  - `/` → 200.
  - `/api/health` → 200 `{"ok":true,"mode":"live",...}`.
  - `/api/signals?profile=moderate` → 200 `mode:"live"`, `sample:false` (signals [] — live, ZEC 429 CoinGecko + XAU suppressed momentum NEUTRAL, bukan bug).
  - `/api/analytics` → terisi (totalChecks 0 sebelum check; t3n.activityCount30d 10).
  - POST `/api/check` (1× berhasil): **200 `checkMode:"live-tee"`, allPassed true** (6/6 answers true, committed false), 1,9 dtk. Analytics sesudahnya: totalChecks 1, uniqueDidsLive 1, checksToday 1, BTCUSDT 1.
- **Blokir 3 — 403 di check pertama:** 2 percobaan check gagal dulu (percobaan 1 gantung 90 dtk tanpa respons — cold start; percobaan 2 HTTP 500 "invoke request failed: server returned HTTP 403") karena agen BARU belum punya grant `check` ke kontrak (grant lama milik agen cdcf). Perbaikan: `npm run grant-and-store` (idempotent) → grant agen baru + re-store profil → check ke-3 berhasil. Kedua percobaan gagal TIDAK tercatat di analytics (totalChecks tetap 0) → tidak membakar kredit.
- **Kredit agen:** didanai 5 + 500 = 505 saat mint; 1 live check berhasil ≈ 15 kredit → sisa ≈ **490** (estimasi; query `getBalance` SDK mengembalikan saldo tenant, bukan saldo agen, jadi angka pasti agen tidak tersedia dari tooling yang ada).
- **Status akhir: DEPLOY SELESAI + TERVERIFIKASI LIVE.** URL final: https://signalvault-t3n.netlify.app (dicatat di submission/SUBMISSION.md + docs/LAUNCH-PLAN.md). Traction 14–22 Des bisa jalan. Submit DoraHacks BELUM dilakukan (butuh keputusan parent — draft submission sudah ada).
- **Perubahan repo belum di-commit:** rename api.ts→api.mts, netlify.toml (nft + komentar), scripts/test-netlify-function.ts, src/app.ts + docs (komentar api.mts), .gitignore (penambahan .netlify oleh sites:create), docs/NETLIFY-DEPLOY-BRIEF-2026-12-08.md (untracked). Commit/push diputuskan parent.
