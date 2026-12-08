# DoraHacks submission — Terminal 3: SignalVault

Status: **DRAFT — deploy live SUDAH terverifikasi 8 Des 2026 17:26 WIB; submit menunggu keputusan parent.**
Deadline: 24 Des 2026 22:59 WIB. Pool $1.800. Skor: Traction 80% +
Visibility 20% (tanpa juri, tanpa demo day — yang paling banyak dipakai
yang menang).

## Teks siap tempel (DoraHacks BUIDL)

**Title:** SignalVault — Sealed Risk Profiles for Trading-Signal Agents

**Short description:**
Trading-signal agent whose per-user risk profile is sealed inside a
Terminal 3 TEE contract. The agent only ever gets yes/no answers — it
can never see, leak, or override your max position, leverage, daily
loss, or blacklisted pairs.

**Long description:**
SignalVault is a live crypto + gold signal agent (BTC, ETH, SOL, XRP,
ZEC, XAUUSD) with a skill-layered engine — momentum base, whale-flow
confirmation, market-rank confirmation, SMC-lite gold zones with macro
sentiment veto — and a hard safety rail: before any signal is shown as
APPROVED, the agent asks the TEE contract `check` against the user's
sealed risk profile. The profile lives in a private T3N map that only
the contract can read; the agent holds only a `check` grant. A second
map books committed daily risk per DID per day, so the vault also
enforces "you already risked 2% today".

Verified live on T3N testnet (contract v0.2.1, id 1252):
- `store` seals a profile; `check` answers yes/no per rule
  (position, leverage, pair blacklist, risk:reward, daily loss,
  open risk, daily risk budget).
- Blacklist enforced: ZECUSDT check returns `pair:false` when the
  sealed profile blacklists ZEC.
- Commit path verified: `committed:true` books into the risk-usage map.
- `checkMode:"live-tee"` on every live answer.

**Repo:** https://github.com/feriyansyahlubis/signalvault-t3n

**Live demo:** https://signalvault-t3n.netlify.app (live 8 Des 2026 17:26 WIB; site Netlify id 1c491184-52e4-47aa-834e-2d6f8e7a60a4; deploy 6b17da0b6f2c460d6f34e619; `/api/health` mode live; 1 live check `checkMode:"live-tee"` allPassed true)
- Dashboard publik (tanpa signup, tanpa wallet): sinyal live + 3 demo
  profile (conservative / moderate / aggressive) + analytics traksi.
- `POST /api/check` untuk live-tee check dengan DID sendiri.

**Demo video:** file lokal siap `build/video/signalvault-demo-v1.mp4`
(100,95 dtk, 1280×720 H.264 + AAC narasi Inggris, 2,5 MB — dibuat 8 Des
~21:12 WIB dari DEMO.md; visual slide dari data live + output terminal asli,
bukan screen recording karena VM tanpa browser headless). ⏳ TODO: upload
YouTube Unlisted + tempel link di sini.

**Contract:** `z:ce5410a1a80da52e0035471919363b0178ad00a6:risk-vault`
v0.2.1, id 1252 (T3N testnet). WIT: `z:signalvault/contracts@0.2.1`
(`store` / `check` / `forget`). Tenant/org DID:
`did:t3n:ce5410a1a80da52e0035471919363b0178ad00a6` (terverifikasi via
`/api/health`, 8 Des ~19:52 WIB). Agent DID:
`did:t3n:74b3b66b159d7998edab970028d369880f9f1072` (~490 credits tersisa,
estimasi 17:27 WIB).

**Traction (8 Des 2026 ~21:01 WIB — isi ulang saat submit):**
- Total checks: 2 (counter `/api/analytics` EPHEMERAL — reset saat cold start
  Netlify; 1 sesudah live check 17:26 WIB, 1 sesudah re-test 21:01 WIB,
  +1 dari check segar untuk video 21:12 WIB)
- Unique live DIDs: 1 saat ini (1 sesudah live check 17:26 WIB — sama, reset)
- T3N 30d activity: 13 (angka tahan lama; naik dari 10 pada 17:26 WIB, 12 pada
  19:52 WIB)
- Checks hari ini: 1 (reset yang sama; 1 live-tee check berhasil 17:26 WIB)
- Live-tee check publik: 2× berhasil 8 Des (17:26 WIB dan 21:01 WIB,
  `checkMode:"live-tee"`, allPassed true, 6/6 answers true). Re-test 19:52 WIB
  dengan DID segar tanpa profil tersegel → HTTP 500 (tidak konklusif —
  kemungkinan DID tanpa profil; 403 tanda kredit habis TIDAK muncul).

## Checklist sebelum submit

- [x] Deploy Netlify live + `/api/health` mode `live` (lihat
      docs/NETLIFY-DEPLOY.md) — 8 Des 2026 17:21 WIB
- [x] 1 live check via URL publik → `checkMode:"live-tee"` — 8 Des 2026 17:26 WIB, allPassed true
- [ ] Demo video ~2 mnt direkam + link ditempel di atas
- [ ] Angka traksi terbaru diisi dari `/api/analytics`
- [ ] Repo publik + README + LICENSE rapi (sudah)
- [ ] Postingan X launch + Telegram @terminal3developer (visibility 20%)
