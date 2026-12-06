/* SignalVault dashboard — fetches /api/signals + /api/analytics, no build step. */
const $ = (s) => document.querySelector(s);
let profile = "moderate";
let profiles = {};

const fmt = (n, d = 2) =>
  n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = (x) => `${(x * 100).toFixed(2)}%`;

function shareText(s) {
  const verdict = s.check.allPassed ? "APPROVED ✅" : "BLOCKED ⛔";
  return (
    `${s.direction} ${s.pair} ${verdict} by my sealed risk profile\n` +
    `Score ${s.score}/10 · Entry ${fmt(s.entry, s.pair === "XRPUSDT" ? 4 : 0)} · ` +
    `SL ${fmt(s.sl, 2)} · TP1 ${fmt(s.tp1, 2)} · TP2 ${fmt(s.tp2, 2)}\n` +
    `via SignalVault on @terminal3io — my risk limits stay sealed in the TEE.`
  );
}

function cardHtml(s) {
  const failing = Object.entries(s.check.answers)
    .filter(([, v]) => !v)
    .map(([k]) => k);
  const decimals = s.pair === "XRPUSDT" ? 4 : s.pair === "BTCUSDT" ? 0 : 2;
  return `
  <article class="card">
    <h3>${s.direction} ${s.pair} ${s.sample ? '<span class="badge dim">SAMPLE</span>' : ""}</h3>
    <div class="score">Score ${s.score}/10 · 24h ${pct(s.r24)} · 6h ${pct(s.r6)} · ${s.checkMode === "live-tee" ? "checked in TEE" : "demo check (local mirror)"}</div>
    <div class="levels">
      <div><span>Entry</span>${fmt(s.entry, decimals)}</div>
      <div><span>Stop loss</span>${fmt(s.sl, decimals)}</div>
      <div><span>Take profit 1 (1.5R)</span>${fmt(s.tp1, decimals)}</div>
      <div><span>Take profit 2 (2.5R)</span>${fmt(s.tp2, decimals)}</div>
    </div>
    <span class="verdict ${s.check.allPassed ? "ok" : "no"}">${s.check.allPassed ? "APPROVED" : "BLOCKED"}</span>
    ${failing.length ? `<p class="failed-rules">Failed: ${failing.join(", ")}</p>` : `<p class="dim">Passes every rule of the ${profile} profile.</p>`}
    <p class="dim">Price: ${s.priceSource}${s.bitgetPrice ? ` · Bitget futures ${fmt(s.bitgetPrice, decimals)}` : ""}</p>
    ${(s.reasons || []).length ? `<p class="dim">${s.reasons.map((r) => r.replace(/</g, "&lt;")).join(" · ")}</p>` : ""}
    ${s.zoneScore != null ? `<p class="dim">SMC zone ${s.zoneScore}/10${s.macroBias ? ` · macro ${s.macroBias}` : ""}${s.expiresAt ? ` · expires ${new Date(s.expiresAt).toLocaleTimeString()}` : ""}</p>` : ""}
    ${s.whaleBias ? `<p class="dim">Whale flow: ${s.whaleBias}${s.rankPosition ? ` · Solana trending #${s.rankPosition}` : ""}</p>` : ""}
    <p class="dim budget">Daily budget left (${profile}): ${s.check.dailyRiskRemaining != null ? `${s.check.dailyRiskRemaining.toFixed(1)}%` : "no cap"}</p>
    <div class="actions">
      <button type="button" data-check="${s.pair}">Run check</button>
      ${s.check.allPassed ? `<button type="button" data-book="${s.pair}">Book it (1% risk)</button>` : ""}
      <a target="_blank" rel="noopener" href="https://twitter.com/intent/tweet?text=${encodeURIComponent(shareText(s))}">Share to X</a>
    </div>
    <p class="dim book-note" data-book-note="${s.pair}"></p>
  </article>`;
}

async function loadSignals() {
  const res = await fetch(`/api/signals?profile=${profile}`);
  const data = await res.json();
  $("#sample-warning").hidden = !data.sample;
  $("#generated").textContent = data.generatedAt
    ? `generated ${new Date(data.generatedAt).toLocaleString()}`
    : "";
  $("#failed").textContent = (data.failed || [])
    .map((f) => `${f.pair}: ${f.error}`)
    .join(" · ");
  const el = $("#signals");
  el.innerHTML = data.signals.length
    ? data.signals.map(cardHtml).join("")
    : "<p>No signals right now — every pair is NEUTRAL or below the score bar. Check back at the next refresh (every 15 minutes).</p>";
  el.querySelectorAll("[data-check]").forEach((b) =>
    b.addEventListener("click", async () => {
      b.disabled = true;
      b.textContent = "Checking…";
      try {
        await fetch("/api/demo-check", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ profile, pair: b.dataset.check }),
        });
        await loadAnalytics();
      } finally {
        b.disabled = false;
        b.textContent = "Run check";
      }
    }),
  );
  el.querySelectorAll("[data-book]").forEach((b) =>
    b.addEventListener("click", async () => {
      b.disabled = true;
      b.textContent = "Booking…";
      const note = document.querySelector(`[data-book-note="${b.dataset.book}"]`);
      try {
        const res = await fetch("/api/demo-check", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ profile, pair: b.dataset.book, commit: true }),
        });
        const data = await res.json();
        if (note) {
          note.textContent = data.committed
            ? `Booked 1% risk. Daily budget left (${profile}): ${data.dailyRiskRemaining != null ? `${data.dailyRiskRemaining.toFixed(1)}%` : "no cap"}. Demo profiles share one budget — your booking spends it for everyone trying the demo.`
            : "Not booked — a rule failed or the daily budget is spent. Nothing was recorded.";
        }
        await Promise.all([loadSignals(), loadAnalytics()]);
      } finally {
        b.disabled = false;
        b.textContent = "Book it (1% risk)";
      }
    }),
  );
}

function outcomeClass(outcome) {
  if (outcome === "TP1 hit") return "ok";
  if (outcome === "SL hit") return "no";
  return "";
}

async function loadHistory() {
  const res = await fetch("/api/history?limit=12");
  const data = await res.json();
  const el = $("#history");
  $("#history-note").textContent = data.outcomeNote || "";
  el.innerHTML = (data.history || []).length
    ? `<table class="history-table"><thead><tr><th>Signal</th><th>Score</th><th>Entry</th><th>Now</th><th>Outcome</th><th>When</th></tr></thead><tbody>` +
      data.history
        .map(
          (h) => `<tr>
            <td>${h.direction} ${h.pair}${h.sample ? ' <span class="badge dim">SAMPLE</span>' : ""}</td>
            <td>${h.score}/10</td>
            <td>${fmt(h.entry, h.pair === "XRPUSDT" ? 4 : 0)}</td>
            <td>${h.currentPrice != null ? fmt(h.currentPrice, h.pair === "XRPUSDT" ? 4 : 0) : "—"}</td>
            <td><span class="verdict ${outcomeClass(h.outcome)}">${h.outcome}</span></td>
            <td>${new Date(h.generatedAt).toLocaleString()}</td>
          </tr>`,
        )
        .join("") +
      "</tbody></table>"
    : "<p class='dim'>No past signals yet — the archive fills up as signals are published (every 15 minutes).</p>";
}

async function loadAnalytics() {
  const res = await fetch("/api/analytics");
  const a = await res.json();
  const t3n = a.t3n;
  $("#stats").innerHTML = `
    <div class="stat"><b>${a.totalChecks}</b><span>risk checks (real users)</span></div>
    <div class="stat"><b>${a.uniqueDids}</b><span>unique DIDs</span></div>
    <div class="stat"><b>${a.uniqueDidsLive}</b><span>unique DIDs via TEE</span></div>
    <div class="stat"><b>${a.checksToday}</b><span>checks today</span></div>
    <div class="stat"><b>${a.signalsGeneratedTotal}</b><span>signals generated</span></div>
    <div class="stat"><b>${t3n && t3n.activityCount30d != null ? t3n.activityCount30d : "—"}</b><span>T3N activity, 30d (live)</span></div>`;
  const max = Math.max(1, ...a.checksByDay.map((d) => d.count));
  $("#chart").innerHTML = a.checksByDay.length
    ? a.checksByDay
        .map(
          (d) =>
            `<div class="bar" style="height:${Math.max(3, (d.count / max) * 70)}px" title="${d.day}: ${d.count} checks"><span>${d.day.slice(5)}</span></div>`,
        )
        .join("")
    : "<p class='dim'>No checks recorded yet — be the first to run one.</p>";
  $("#analytics-note").textContent =
    `DIDs are SHA-256 hashed before storage, never kept raw. ` +
    `${a.demoChecks} demo-profile click(s) are counted separately and never as users. ` +
    (t3n
      ? "T3N counts come from the organisation usage report."
      : "T3N counts appear once the server runs in live mode.");
}

async function loadHealth() {
  const res = await fetch("/api/health");
  const h = await res.json();
  const badge = $("#mode-badge");
  badge.textContent = h.mode === "live" ? "● LIVE — TEE checks on Terminal 3" : "● LOCAL DEMO — no T3N key yet";
  $("#contract-badge").textContent = h.t3n
    ? `${h.t3n.contract} · ${h.t3n.env} · ${h.t3n.tenantDid.slice(0, 18)}…`
    : "contract: not registered yet (see docs/SETUP-T3.md)";
}

function renderProfileButtons() {
  const names = Object.keys(profiles);
  $("#profile-buttons").innerHTML = names
    .map((n) => `<button type="button" data-profile="${n}" class="${n === profile ? "active" : ""}">${n}</button>`)
    .join("");
  document.querySelectorAll("[data-profile]").forEach((b) =>
    b.addEventListener("click", () => {
      profile = b.dataset.profile;
      renderProfileButtons();
      loadSignals();
    }),
  );
}

async function init() {
  const res = await fetch("/api/profiles");
  profiles = (await res.json()).profiles;
  renderProfileButtons();
  await Promise.all([loadHealth(), loadSignals(), loadAnalytics(), loadHistory()]);
  $("#refresh").addEventListener("click", () => Promise.all([loadSignals(), loadAnalytics(), loadHistory()]));
  setInterval(() => Promise.all([loadSignals(), loadAnalytics(), loadHistory()]), 60_000);
}

init().catch((e) => {
  document.querySelector("#signals").innerHTML = `<p>Failed to load: ${e.message}</p>`;
});
