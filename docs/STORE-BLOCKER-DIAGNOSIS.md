# STORE blocker — diagnosis: contract fails to load on testnet

**Date:** 7 Dec 2026 ~14:00 WIB
**Status:** Root cause identified with local proof. Fix = toolchain pin + rebuild + re-register. No contract code changes needed.
**Failing call:** `store` (self-call) → `RPC Error: The contract could not be compiled or loaded. Check that it only imports the host interfaces the platform allows. [a89cd654-6a71-4a7b-be8b-88e05b4c2b42]`
**Registered artifact:** `z:ce5410a1a80da52e0035471919363b0178ad00a6:risk-vault`, version `0.1.0`, contract id `1248` (built with rustc 1.100.1, 197.534 bytes, sha256 `266b3795…`).

## Verdict (one line)

The component is well-formed and its WIT is byte-identical to Terminal 3's own
reference — but it was built with **rustc 1.100.1, whose std imports
`wasi:*@0.2.12`**, and the testnet node (Trinity `testnet-v1.0.14`, Nov 2026)
predates WASI 0.2.12, so the component cannot link. Rebuild with an older Rust
toolchain that emits `wasi:*@0.2.0` and the load failure should clear.

## Cause ranking

### 1. (Most likely) WASI interface version too new — rustc 1.100.1 emits `wasi:*@0.2.12`

**Evidence — import list extracted from the registered artifact** (strings scan
of the component-type section; `wasm-tools` install failed on this VM for lack
of /tmp space, but the versioned interface names are verbatim in the binary):

| Import (registered artifact, rustc 1.100.1) | Test rebuild (rustc 1.85.0, same sources) |
|---|---|
| `host:tenant/tenant-context@2.0.0` | identical |
| `host:interfaces/logging@2.4.0` | identical |
| `host:interfaces/kv-store@2.4.0` | identical |
| `wasi:io/poll`, `wasi:clocks/*`, `wasi:io/error`, `wasi:io/streams`, `wasi:cli/*` — **all `@0.2.12`** | **all `@0.2.0`** |

The test rebuild was done in this diagnosis from an untouched copy of
`contract/` (`cargo +1.85.0 build --target wasm32-wasip2 --release`):
valid component, same exports (`z:signalvault/contracts@0.2.0#store|check|forget`),
197.659 bytes, sha256 `b03550b8…`. A copy of that test artifact is at
`/tmp/signalvault-risk-vault-rust1.85.0.wasm` — proof the fix builds, not the
artifact to register (rebuild in-repo after pinning, see below).

**Why this fails the load:** the component model links versioned interface
imports against the host's exports. The node itself states its policy in the
[Changelog, testnet-v1.0.13](https://docs.terminal3.io/developers/adk/changelog):
"the node links any `@2.x` import against its current package" — i.e. an
import is satisfied only by a host export of the same major version at or
above the requested version. The node (released 27 Nov 2026) bundles a
wasmtime whose WASI is older than 0.2.12, so every `wasi:*@0.2.12` import is
unsatisfiable and instantiation fails with exactly this error. The error text
says it outright: *"Check that it only imports the host interfaces the
platform allows."*

**Why the version gap exists:** the repo has **no `rust-toolchain.toml`**,
so `npm run contract:build` used whatever stable Rust was installed —
1.100.1 (25 Nov 2026). The reference contracts were authored/verified when
the current stable was months older.

### 2. (Ruled out) `host:interfaces@2.4.0` / `host:tenant@2.0.0` version mismatch

The [Changelog](https://docs.terminal3.io/developers/adk/changelog)
(testnet-v1.0.13) says verbatim: *"A contract built against `@2.4.0` still
links: the node links any `@2.x` import against its current package."* Our
`2.4.0` / `2.0.0` imports are therefore fine. The
[write-contract doc](https://docs.terminal3.io/developers/adk/get-started/walkthrough/write-contract)
also confirms the vendored WIT (`host:interfaces@2.4.0`,
`host:tenant@2.0.0`, from Trinity `testnet-v1.0.12`) is what the public
testnet runs.

### 3. (Ruled out) WIT shape / export shape / build recipe

- `contract/wit/world.wit` is **identical** to the reference
  [`agent-vault-starter`](https://github.com/Terminal-3/agent-vault-starter)
  `wit/world.wit` except for package/world names (`z:signalvault@0.2.0` /
  `signalvault-risk-vault` vs `z:agent-vault@0.1.0` / `agent-vault`): same
  three host imports, same `contracts` interface, same `generic-input`
  record (`input`, `user-profile`, `context`), same `store`/`check`/`forget`
  signatures returning `result<list<u8>, string>`.
- `contract/Cargo.toml` is essentially identical to the reference's:
  `wit-bindgen 0.49`, same deps, same `[profile.release]`, same
  `crate-type = ["cdylib", "lib"]`.
- Build command matches the
  [build-contract doc](https://docs.terminal3.io/developers/adk/get-started/walkthrough/build-contract)
  exactly (`cargo build --target wasm32-wasip2 --release`, "You do not need
  `cargo-component`").
- The artifact is a genuine component (magic `00 61 73 6d 0d 00 01 00`),
  not a core module.

### 4. (Ruled out) Grant / map ACL / credits

The grant (`agent → contract:check`) succeeded and the maps exist — and the
error occurs at component **load**, before any map access or grant check
runs. Registration itself also succeeded (id 1248), so this is not a quota
or registration problem either.

## Residual risk to watch after the fix

The 1.85.0 test build additionally imports `wasi:filesystem/preopens@0.2.0`
and `wasi:filesystem/types@0.2.0` (the 1.100.1 build does not — its std
strips them). The docs say the host provides the `wasi:*` imports std adds,
and wasmtime's standard WASI linking includes filesystem, so this is
expected to link — but if the node turns out not to link `wasi:filesystem`
at all, the rebuild would fail the same way on a different import. If that
happens, the next step is **not** another toolchain guess: escalate to the
developer Telegram with the `request_id` (see "If it still fails" below).

## Update 7 Des 2026 ~14:15 WIB — fix diterapkan, store TETAP GAGAL (hipotesis WASI terbantah)

- `contract/rust-toolchain.toml` ditambahkan (`channel = "1.85.0"`, target `wasm32-wasip2`).
  Catatan: `npm run contract:build` dari root TIDAK memakai pin (rustup membaca
  toolchain file dari cwd, bukan dari `--manifest-path`) — rebuild harus eksplisit
  `cargo +1.85.0 build --manifest-path contract/Cargo.toml --target wasm32-wasip2 --release`.
- Rebuild 1.85.0: sha256 `b03550b8…` — PERSIS sama dengan artefak tes diagnosis.
  Import terverifikasi: semua `wasi:*@0.2.0` (+ `wasi:filesystem/preopens|types@0.2.0`),
  `host:interfaces/*@2.4.0`, `host:tenant/*@2.0.0`. `cargo test` lolos.
- `SIGNALVAULT_CONTRACT_VERSION=0.2.0` di `.env`, `npm run register-contract` →
  **contract id 1249** (map `risk-vault` + `risk-usage` dipindah ke 1249).
  `.env` diperbarui: `SIGNALVAULT_CONTRACT_ID=1249`.
- `npm run grant-and-store` (2×, retry sesuai docs) → **GAGAL IDENTIK**:
  `RPC Error: The contract could not be compiled or loaded. ...`
  request_id `ffde7cd3-8eaa-4d11-9e0c-69655bf2118c` lalu
  `d854454c-27be-4d46-87a3-4de750db926c`.
- **Kesimpulan: hipotesis #1 (WASI 0.2.12) TERBANTAH oleh bukti live** — artefak dengan
  `wasi:*@0.2.0` murni tetap ditolak dengan pesan yang sama. Penyebabnya bukan
  versi WASI. Kandidat tersisa: (a) node tidak me-link `wasi:filesystem`
  (satu-satunya import baru di build 1.85.0), atau (b) masalah sisi platform
  lain (mis. allowlist import node lebih sempit dari docs). **JANGAN tebak
  toolchain lagi.**
- **Langkah berikut: eskalasi ke grup developer Telegram @terminal3developer**
  (manusia — user) dengan `request_id` terbaru `d854454c-27be-4d46-87a3-4de750db926c`,
  versi gagal `0.2.0` (id 1249), dan daftar import di atas. Tunggu jawaban
  dev sebelum membakar ronde berikutnya.

## Fix (minimal, in order)

No changes to `contract/wit/`, `contract/src/`, or `contract/Cargo.toml`.

1. **Pin the toolchain** — new file `contract/rust-toolchain.toml` (or repo
   root; `contract/` keeps it next to the crate):
   ```toml
   [toolchain]
   channel = "1.85.0"
   targets = ["wasm32-wasip2"]
   ```
   (`1.85.0` is already installed on this VM with the `wasm32-wasip2`
   target, so no download is needed here. Any toolchain emitting
   `wasi:*@0.2.0` works; 1.85.0 is the one proven locally.)
2. **Rebuild in-repo:**
   ```bash
   npm run contract:build
   ```
   Then confirm the import versions dropped — `wasm-tools` was not installable
   on this VM (512 MB `/tmp` filled during `cargo install wasm-tools`), so
   use the fallback check:
   ```bash
   python3 -c "
   import re
   d=open('contract/target/wasm32-wasip2/release/signalvault_risk_vault.wasm','rb').read()
   print(sorted(set(re.findall(rb'(?:wasi:[a-z0-9/\-]+|host:[a-z0-9/\-]+)@[\d.]+', d))))"
   ```
   Expect: `host:interfaces/*@2.4.0`, `host:tenant/*@2.0.0`,
   `wasi:*@0.2.0`. If `wasm-tools` is available, the authoritative check is
   `npm run contract:wit`.
3. **Sanity:** `cargo test --manifest-path contract/Cargo.toml` (native logic
   tests must still pass) and `npm run verify` if time allows.
4. **Bump the registered version and re-register.** The registered version
   is `0.1.0`; registration refuses a version that is not higher, so set
   `SIGNALVAULT_CONTRACT_VERSION=0.2.0` in `.env` (aligns with the WIT
   package version `z:signalvault@0.2.0`; any value `> 0.1.0` works), then:
   ```bash
   npm run register-contract
   ```
   This is the correct path (per `docs/SETUP-T3.md` §3): `registerContract`
   in `src/t3n.ts` re-creates both maps if missing, or — since they already
   exist — calls `tenant.maps.update` to move the `readers`/`writers` ACL to
   the **new** contract id. No manual map work is needed, and no data is
   lost (the maps are keyed by tenant, not by contract version). Do **not**
   re-run `setup-agent` (org + agent already exist; org creation is not
   idempotent) and do **not** delete the old contract version.
5. **Verify live:**
   ```bash
   npm run grant-and-store   # self-call store + agent grant; expect stored:true
   ```
   Then a live agent `check` (the grant is on the contract **name**
   `z:<tid>:risk-vault`, so it survives the version bump — re-verify anyway
   via the server's `POST /api/check` in LIVE mode, expecting
   `checkMode: "live-tee"`).

## If it still fails

1. Retry the exact `store` call once — the docs'
   [Common Errors](https://docs.terminal3.io/developers/adk/tips/common-errors)
   triage says a single unhealthy node can 500 an otherwise-correct request.
2. If it fails identically, it is a platform-side issue, not our code:
   report in the developer Telegram with the **new `request_id`**, the
   failing version, and the component's import list from step 2 above.
   Do not burn more rounds guessing toolchains.

## Notes for the record

- This failure is **not** in the docs'
  [Common Errors](https://docs.terminal3.io/developers/adk/tips/common-errors)
  table — the message is a generic load-time failure, which is consistent
  with an unsatisfiable import (the same class as the documented `ap2`
  removal: "A contract that still imports it will fail to instantiate").
- `wasm-tools` could not be installed on this VM: `/tmp` is a 512 MB tmpfs
  and `cargo install wasm-tools` filled it (leftover build dir removed;
  `/tmp` is back to 1% used). If the parent retries the install, set
  `CARGO_BUILD_BUILD_DIR` to a directory on `/home/hatch` first.
- Test-build artefacts from this diagnosis: `/tmp/signalvault-risk-vault-rust1.85.0.wasm`
  (sha256 `b03550b85824d4fd028cb5feca44ffc107e5598d691dc328773421694978bde9`).
  Intermediate build dirs were deleted.

## Update 7 Des 2026 ~16:22 WIB — `wasm-tools component wit` dijalankan, import list BERSIH

Atas permintaan Ian C (owner, grup Telegram Terminal 3 Official Developer):
- `cargo install wasm-tools` GAGAL: `/tmp` adalah tmpfs 512 MB, penuh (506 MB artefak build) → "No space left on device". Solusi: unduh binary prebuilt v1.264.0 dari GitHub releases (`wasm-tools-1.264.0-x86_64-linux.tar.gz`, 6 MB), terinstal di `~/.local/bin/wasm-tools`.
- Perintah Ian dijalankan pada artefak terdaftar persis (id 1249, sha256 `b03550b8…`): `wasm-tools component wit contract/target/wasm32-wasip2/release/signalvault_risk_vault.wasm`. Output lengkap tersimpan di `docs/wasm-tools-component-wit.txt` (4.584 byte).
- HASIL: import list BERSIH — hanya 3 host interface yang dideklarasikan (`host:tenant/tenant-context@2.0.0`, `host:interfaces/logging@2.4.0`, `host:interfaces/kv-store@2.4.0`) + set standar `wasi:*@0.2.0` yang ditambahkan Rust std (`cli/environment`, `cli/exit`, `io/error`, `io/streams`, `cli/stdin`, `cli/stdout`, `cli/stderr`, `clocks/wall-clock`, `filesystem/types`, `filesystem/preopens`). TIDAK ADA `host:*` tambahan, TIDAK ADA `wasi:*` di luar set standar, semua versi `@0.2.0` (tidak ada 0.2.12). Export: `z:signalvault/contracts@0.2.0` (`store`/`check`/`forget`).
- KESIMPULAN: hipotesis "dependensi menarik import ekstra" TERBANTAH. Sesuai janji Ian, bola sekarang di tim T3N: trace exact instantiation failure di sisi mereka. Request ID store yang gagal: `ffde7cd3-8eaa-4d11-9e0c-69655bf2118c` dan `d854454c-27be-4d46-87a3-4de750db926c`.
- Langkah berikut: user tempel output lengkap + ringkasan ke grup Telegram; tunggu trace dari tim T3N. JANGAN tebak toolchain / ubah kontrak lagi sampai ada arahan mereka.

## Update 7 Des 2026 ~21:23–21:35 WIB — Ian C menemukan akar masalah: ABI mismatch kv-store key (string vs list<u8>) — DIPERBAIKI, STORE BERHASIL

Ian membalas di grup Telegram (screenshot user, 21:23 WIB). Setelah melihat
import dump yang bersih itu, ia menemukan yang terlewat: **interface
`kv-store` node T3N memakai `key: list<u8>` (bytes), sedangkan komponen
kita mendeklarasikan `key: string`** — mismatch ABI nyata di ketiga fungsi
kv-store (tenant-context dan logging fine). Ia yang mengutip dump kita:

- Kita (terkompilasi): `get: func(%map: string, key: string)`,
  `put: func(%map: string, key: string, value: list<u8>)`,
  `delete: func(%map: string, key: string)`.
- Node sebenarnya: `get: func(map-name: string, key: list<u8>)`,
  `put: func(map-name: string, key: list<u8>, value: list<u8>)`,
  `delete: func(map-name: string, key: list<u8>)`.

Verifikasi klaim Ian terhadap repo (sebelum mengubah apa pun): letak
deklarasi ada di `contract/wit/deps/host-interfaces.wit` (bukan di
`world.wit` — world.wit hanya meng-import `host:interfaces/kv-store@2.4.0`).
File itu memang mendeklarasikan `key: string` di ketiga fungsi, persis
seperti dump Ian — **klaim Ian TERKONFIRMASI**. Sumber kesalahan: file itu
disalin dari walkthrough docs.terminal3.io, yang menampilkan `string`;
node-nya memakai `list<u8>`.

### Perbaikan (v0.2.1)

1. `contract/wit/deps/host-interfaces.wit`: `key: string` → `key: list<u8>`
   di `get`/`put`/`delete` (+ komentar asal-usul fix). `map` tetap `string`.
2. `contract/src/lib.rs`: kelima call site kv-store kini melewatkan key
   sebagai bytes (`key.as_bytes()` / `usage_key.as_bytes()`). Isi key TIDAK
   berubah (tetap hex DID / `{did_hex}:{day}` sebagai bytes), jadi tidak ada
   masalah migrasi — dan map memang masih kosong karena `store` belum pernah
   berhasil. `logic.rs` (dan test-nya, yang mengassert key berupa String
   `"deadbeef"`) TIDAK disentuh. Satu slip saat edit: `?` di `match
   kv_store::get(&usage_map(), ...)` sempat terhapus → error E0308,
   diperbaiki, build lolos.
3. Version bump 0.2.0 → **0.2.1** (WIT package, Cargo.toml, package.json,
   `src/config.ts` CONTRACT_VERSION_DEFAULT, `scripts/verify.ts`,
   `src/mcp-server.ts`, `.env`): WAJIB, karena node menolak re-register
   versi yang sama ("not higher than current version" — lihat
   `src/t3n.ts:registerContract`).

### Build + verifikasi artefak

- `cargo test` native: **17/17 PASS**.
- `cargo +1.85.0 build --manifest-path contract/Cargo.toml --target wasm32-wasip2 --release`: sukses. Artefak 197.659 byte, sha256 `3221eeb74fe724184fa56c82fb7b4c55bac6ccb6a753dfd71ce5cb13309a3db0` (artefak lama v0.2.0: `b03550b8…`).
- `wasm-tools component wit` pada artefak baru (output lengkap:
  `docs/wasm-tools-component-wit-v021.txt`; dump lama v0.2.0 tetap di
  `docs/wasm-tools-component-wit.txt` sebagai arsip): ketiga fungsi kv-store
  kini **`key: list<u8>`**, persis sama dengan interface node. Export:
  `z:signalvault/contracts@0.2.1`. Interface lain tidak berubah.
- `npx tsc --noEmit`: bersih. `npm test` (TS): **29/29 PASS**.

### Re-register + grant-and-store — BERHASIL

- `npm run register-contract` (v0.2.1): kontrak terdaftar sebagai
  **contract id 1252**; kedua map (`risk-vault`, `risk-usage`) ACL-nya
  dipindah ke 1252 oleh script (create → already exists → update).
  `.env` diperbarui: `SIGNALVAULT_CONTRACT_ID=1252`,
  `SIGNALVAULT_CONTRACT_VERSION=0.2.1` (`.env` tetap chmod 600,
  git-ignored; tidak ada secret yang ditulis ke log/output).
- `npm run grant-and-store` (percobaan pertama, tanpa retry):
  grant `check` ke agen `did:t3n:cdcfd6af632766df67c198218624fb114c4b0291`
  sukses, lalu **`profile stored: true`** (owner
  `did:t3n:ce5410a1a80da52e0035471919363b0178ad00a6`). Store-blocker
  **SELESAI** — tidak ada lagi error "The contract could not be compiled
  or loaded".
- `npm run verify-setup`: semua hijau (node 24.22.1, SDK 5.45.0, WASM,
  key, ORG/AGENT DID, kontrak, CoinGecko/Bitget/gold-api 200).

### Live check end-to-end — `checkMode: "live-tee"`

Server dijalankan (`npm start`, :3000, mode live, kontrak v0.2.1), lalu:

```
POST /api/check {"pii_did":"did:t3n:ce5410a1a80da52e0035471919363b0178ad00a6",
  "rules":{"position_pct":1,"leverage":3,"pair":"BTCUSDT","risk_reward":1.5,
  "daily_loss_pct":0,"open_risk_pct":1}}
→ {"answers":{"daily_loss_pct":true,"leverage":true,"open_risk_pct":true,
   "pair":true,"position_pct":true,"risk_reward":true},
   "allPassed":true,"committed":false,"checkMode":"live-tee"}
```

Server dibiarkan jalan di :3000 (mode live) untuk demo/traction.
Langkah berikut (BELUM dilakukan): deploy Vercel → traction sprint →
submit DoraHacks sebelum 24 Des 2026 22:59 WIB. Target skor: 80% traksi.

### Addendum 21:35–21:45 WIB — live check terbukti penuh + temuan biaya kredit

- Verifikasi live lengkap (semua `checkMode: "live-tee"`):
  - `check` biasa (BTCUSDT): semua jawaban `true`, `allPassed: true`.
  - `check` pair ZECUSDT (blacklisted di profil tersimpan): `pair: false`,
    `allPassed: false` — profil tersegel benar-benar ditegakkan.
  - `check` + commit (`commit_risk_pct: 1`, day `2026-12-07`):
    `daily_risk: true`, **`committed: true`** — jalur map kedua
    (`risk-usage`, get+put dengan key bytes) ikut terbukti live.
- **Temuan operasional — biaya kredit agen TINGGI:** tiap invoke `check`
  membakar ~15 kredit (pola teramati: funding 5 → 1 check lalu 403
  `insufficient_credit`; +5 → 1 check; +50 → 2 check). Bukan bug
  kontrak — grant tetap valid, yang habis saldonya. Agen di-top-up
  500 kredit (total funding hari ini 560 kredit dari saldo akun 20.000
  test credits → ~1.300 check tersisa di akun). Untuk demo/traction:
  top-up agen dalam jumlah besar sekaligus dan pantau saldo; bila
  `/api/check` 403 `insufficient_credit`, top-up lagi — jangan kira
  kontraknya rusak.
