// AI Research Desk frontend (vanilla JS). All server text is escaped before rendering:
// feed items are untrusted and may contain HTML.
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pct = (x, d = 0) => (x == null ? "n/a" : `${(x * 100).toFixed(d)}%`);
const inr = (x) => `₹${Number(x || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
const api = async (url, opts) => {
  const r = await fetch(url, opts && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(opts) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
};

let CFG = null, RUN = null, TAB = "forecast";
const docCache = new Map();

async function init() {
  CFG = await api("/api/config");
  $("#disclaimer").textContent = "⚠ " + CFG.disclaimer;
  $("#mode").textContent = CFG.llm ? `Agents: ${CFG.model}` : "Offline rule-based mode (no API key)";
  updateCost(CFG.usage);
  $("#symbol").innerHTML = CFG.universe.map((u) => `<option value="${u.symbol}">${esc(u.name)} · ${u.sector}</option>`).join("");
  $("#fScope").innerHTML += CFG.universe.map((u) => `<option value="${u.symbol}">${esc(u.name)}</option>`).join("");
  const shocks = await api("/api/shocks");
  $("#shocks").innerHTML = shocks.map((s, i) => `<button data-i="${i}">⚡ ${esc(s.label)}</button>`).join("");
  $("#shocks").onclick = (e) => {
    const s = shocks[e.target.dataset.i];
    if (!s) return;
    const scope = s.scope === "MARKET" ? "MARKET" : `${s.scope}.NS`;
    $("#fScope").value = scope; $("#fTitle").value = s.title; $("#fPublisher").value = s.publisher; $("#fUrl").value = s.url; $("#fText").value = s.text;
    $("#addResult").innerHTML = `<div class="result"><b>Expected:</b> ${esc(s.expect)}</div>`;
    if (scope !== "MARKET") $("#symbol").value = scope;
  };
  $("#analyzeBtn").onclick = () => run(false);
  $("#refreshBtn").onclick = () => run(true);
  $("#addBtn").onclick = addItem;
  $("#tabs").onclick = (e) => { if (e.target.dataset.tab) { TAB = e.target.dataset.tab; render(); } };
  document.addEventListener("click", (e) => { if (!e.target.closest(".cite") && !e.target.closest(".pop")) $("#pop").classList.add("hidden"); });
  loadHistory();
}

function updateCost(u) {
  if (u) $("#cost").textContent = `LLM calls ${u.calls} · ≈$${(u.usd || 0).toFixed(3)}`;
}

async function run(force) {
  const symbol = $("#customSymbol").value.trim() || $("#symbol").value;
  $("#analyzeBtn").disabled = $("#refreshBtn").disabled = true;
  $("#steps").innerHTML = "<li>Starting…</li>";
  try {
    const job = await api("/api/analyze", { symbol, force });
    let j = job;
    while (j.status === "running") {
      await new Promise((r) => setTimeout(r, 1200));
      j = await api(`/api/jobs/${job.id}`);
      $("#steps").innerHTML = j.steps.map((s, i) => `<li class="${i < j.steps.length - 1 || j.status === "done" ? "done" : ""}">${esc(s.s)} <span class="muted">${(s.t / 1000).toFixed(0)}s</span></li>`).join("");
    }
    if (j.status === "error") throw new Error(j.error);
    await openRun(j.runId);
    loadHistory();
    updateCost((await api("/api/config")).usage);
  } catch (e) {
    $("#steps").innerHTML += `<li class="err">Error: ${esc(e.message)}</li>`;
  } finally {
    $("#analyzeBtn").disabled = $("#refreshBtn").disabled = false;
  }
}

async function openRun(id) {
  RUN = await api(`/api/runs/${id}`);
  for (const id of new Set(RUN.facts.flatMap((f) => f.passage_ids.map((p) => p.split("#")[0]))))
    if (!docCache.has(id)) docCache.set(id, await api(`/api/docs/${id}`));
  render();
}

async function loadHistory() {
  const runs = await api("/api/runs");
  $("#history").innerHTML = runs.map((r) => `<li data-id="${r.id}"><span>${esc(r.name)} <span class="muted">${new Date(r.at).toLocaleTimeString()}</span></span><b>${pct(r.probability)} ${r.delta != null ? `<span class="${r.delta >= 0 ? "ok" : "no"}">${r.delta >= 0 ? "▲" : "▼"}${Math.abs(r.delta * 100).toFixed(0)}</span>` : ""}</b></li>`).join("") || `<li class="muted">No runs yet</li>`;
  $("#history").onclick = (e) => { const li = e.target.closest("li[data-id]"); if (li) openRun(li.dataset.id); };
}

async function addItem() {
  const body = { scope: $("#fScope").value, title: $("#fTitle").value, publisher: $("#fPublisher").value, url: $("#fUrl").value, text: $("#fText").value };
  if (!body.text.trim()) return alert("Add some body text");
  $("#addBtn").disabled = true;
  try {
    const d = await api("/api/feed", body);
    $("#addResult").innerHTML = `<div class="result"><span class="status-pill ${d.status}">${d.status}</span> <b>${esc(d.id)}</b> · ${esc(d.trust.label)}
      <ul class="reasons">${d.reasons.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>
      ${d.scope !== "MARKET" ? "" : `<div class="muted">Applies to every company.</div>`}
      <button class="primary" id="rerun">Re-run analysis now</button></div>`;
    $("#rerun").onclick = () => { if (d.scope !== "MARKET") { $("#symbol").value = d.scope; $("#customSymbol").value = ""; } run(false); };
  } catch (e) {
    $("#addResult").innerHTML = `<div class="result no">${esc(e.message)}</div>`;
  } finally {
    $("#addBtn").disabled = false;
  }
}

// ---------- citations ----------
const factById = (id) => RUN.facts.find((f) => f.id === id);
const chips = (ids) => (ids || []).map((id) => `<span class="cite" data-f="${esc(id)}">${esc(id)}</span>`).join("");
const inlineCites = (text) => esc(text).replace(/\[(F\d+(?:,\s*F\d+)*)\]/g, (_, ids) => chips(ids.split(/,\s*/)));

document.addEventListener("click", (e) => {
  const c = e.target.closest(".cite");
  if (!c || !RUN) return;
  const f = factById(c.dataset.f);
  if (!f) return;
  const html = f.passage_ids.map((pid) => {
    const d = docCache.get(pid.split("#")[0]);
    const p = d?.passages.find((x) => x.id === pid);
    return `<div><b>${esc(pid)}</b> · ${esc(d?.publisher)} <span class="status-pill ${d?.status}">tier ${d?.trust.tier}</span>
      <blockquote>${esc(p?.text)}</blockquote>
      <div class="small">${esc(d?.title)} · ${esc((d?.publishedAt || "").slice(0, 10))} ${d?.url ? `· <a href="${esc(d.url)}" target="_blank" rel="noopener noreferrer">open source ↗</a>` : ""}</div></div>`;
  }).join("<hr>");
  const pop = $("#pop");
  pop.innerHTML = `<div><b>${esc(f.id)}</b>: ${esc(f.claim)}</div><div class="small muted">support score ${f.support} · ${esc(f.category)} · ${esc(f.direction)}</div><hr>${html}`;
  const r = c.getBoundingClientRect();
  pop.style.left = Math.min(window.innerWidth - 440, r.left) + "px";
  pop.style.top = Math.min(window.innerHeight - 260, r.bottom + 6) + "px";
  pop.classList.remove("hidden");
});

// ---------- views ----------
function render() {
  document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === TAB));
  if (TAB === "portfolio") return renderPortfolio();
  if (!RUN) return;
  ({ forecast: renderForecast, explain: renderExplain, debate: renderDebate, sources: renderSources })[TAB]();
}

const points = (arr) => `<ul class="points">${(arr || []).map((p) => `<li>${esc(p.point)} ${chips(p.fact_ids)}</li>`).join("") || "<li class='muted'>None</li>"}</ul>`;

function renderForecast() {
  const v = RUN.verdict, f = RUN.forecast;
  const d = RUN.delta;
  $("#view").innerHTML = `
    <div class="card">
      <div class="hero">
        <div class="prob">${pct(f.probability)}<small>chance to beat the NIFTY 50<br>over 4 weeks (to ${esc(f.resolvesOn)})</small></div>
        <div style="flex:1">
          <h2 style="margin:0">${esc(RUN.meta.name)} <span class="muted small">${esc(RUN.symbol)} · ${esc(RUN.meta.sector)}</span></h2>
          <span class="stance ${v.stance}">${esc(v.stance)}</span>
          <div class="meter"><i style="left:calc(${f.probability * 100}% - 2px)"></i></div>
          <div class="meter-l"><span>Likely underperform</span><span>Coin flip (50%)</span><span>Likely outperform</span></div>
        </div>
      </div>
      <p style="margin-top:14px">${esc(v.thesis)}</p>
      ${RUN.previous ? `<div class="change ${d > 0.005 ? "up" : d < -0.005 ? "down" : ""}"><b>What changed since the last run (${pct(RUN.previous.probability)} → ${pct(f.probability)}):</b> ${esc(v.change_vs_previous)}</div>` : ""}
      ${RUN.warnings?.length ? `<div class="change down small"><b>Degraded run:</b> ${RUN.warnings.map(esc).join("<br>")}</div>` : ""}
      <div class="small muted">Quant baseline: ${pct(RUN.quant.probability)} (${esc(RUN.quant.explain)}) · Mode: ${esc(RUN.mode)} · ${RUN.seconds}s · ${RUN.cost.calls} LLM calls ≈ $${RUN.cost.usd}</div>
    </div>
    <div class="grid2">
      <div class="card"><h3>Why it could beat the index</h3>${points(v.key_drivers)}</div>
      <div class="card"><h3>Key risks</h3>${points(v.key_risks)}</div>
    </div>
    <div class="grid2">
      <div class="card"><h3>What would change our mind</h3><ul class="points">${v.what_would_change_my_mind.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>
      <div class="card"><h3>Kept out of this analysis</h3><p>${esc(v.excluded_information_note)}</p>
        ${RUN.heldOut.map((h) => `<div class="small"><span class="status-pill ${h.status}">${h.status}</span> ${esc(h.id)} · ${esc(h.publisher)}: <span class="muted">${esc(h.reasons.at(-1) || "")}</span></div>`).join("")}</div>
    </div>
    <div class="card small muted">${esc(RUN.disclaimer)}</div>`;
}

function renderExplain() {
  const x = RUN.explanation;
  $("#view").innerHTML = `
    <div class="card"><h2 style="margin-top:0">${esc(x.headline)}</h2>
      <p>${inlineCites(x.plain_english)}</p>
      <h3>What this means for you</h3><p>${inlineCites(x.what_it_means_for_you)}</p>
      <div class="row"><button id="speakEn">🔊 Listen (English)</button><button id="speakHi">🔊 सुनें (Hindi)</button><button id="stop">Stop</button></div>
    </div>
    <div class="card"><h3>हिंदी में सारांश</h3><p class="hindi">${inlineCites(x.hindi_summary)}</p></div>
    <div class="card"><h3>Words you might not know</h3><table>${x.glossary.map((g) => `<tr><th>${esc(g.term)}</th><td>${esc(g.meaning)}</td></tr>`).join("")}</table></div>
    <div class="card small muted">${esc(RUN.disclaimer)}</div>`;
  const speak = (text, lang) => {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text.replace(/\[F\d+(,\s*F\d+)*\]/g, ""));
    u.lang = lang;
    const v = speechSynthesis.getVoices().find((v) => v.lang === lang) || speechSynthesis.getVoices().find((v) => v.lang.startsWith(lang.slice(0, 2)));
    if (v) u.voice = v;
    u.rate = 0.95;
    speechSynthesis.speak(u);
  };
  $("#speakEn").onclick = () => speak(`${x.headline}. ${x.plain_english} ${x.what_it_means_for_you} ${RUN.disclaimer}`, "en-IN");
  $("#speakHi").onclick = () => speak(x.hindi_summary.replace(/\[F\d+(,\s*F\d+)*\]/g, ""), "hi-IN");
  $("#stop").onclick = () => speechSynthesis.cancel();
}

function renderDebate() {
  const agent = (r, a, title) => `<div class="card agent ${r}"><h4>${title} <span class="p">${pct(a.probability_beat_index)}</span></h4>
    <div class="small muted">${esc(a.stance_summary)}</div>${points(a.arguments)}
    ${a.rebuttals?.length ? `<div class="round">Rebuttals</div><ul class="points">${a.rebuttals.map((x) => `<li><b>→ ${esc(x.to_agent)}:</b> ${esc(x.point)} ${chips(x.fact_ids)}</li>`).join("")}</ul>` : ""}</div>`;
  const names = { bull: "🐂 Bull", bear: "🐻 Bear", skeptic: "🧐 Risk skeptic" };
  const round = (k) => `<div class="grid3">${["bull", "bear", "skeptic"].map((r) => agent(r, RUN.debate[k][r], names[r])).join("")}</div>`;
  $("#view").innerHTML = `<div class="round">Round 1: opening arguments</div>${round("round1")}
    <div class="round">Round 2: rebuttals and updated probabilities</div>${round("round2")}
    <div class="card"><h3>⚖️ Judge's verdict: ${pct(RUN.verdict.probability_beat_index)} · <span class="stance ${RUN.verdict.stance}">${esc(RUN.verdict.stance)}</span></h3><p>${esc(RUN.verdict.debate_verdict)}</p></div>`;
}

async function renderSources() {
  const feed = await api(`/api/feed?symbol=${encodeURIComponent(RUN.symbol)}`);
  feed.forEach((d) => docCache.set(d.id, d));
  const a = RUN.citationAudit;
  const used = new Set(RUN.docIds);
  $("#view").innerHTML = `
    <div class="card"><h3>Citation audit for this run</h3>
      <div class="kpi"><div><b>${a.factsAccepted}/${a.factsProposed}</b>facts passed verification</div>
      <div><b>${a.rejected.length}</b>facts rejected</div><div><b>${a.droppedPoints.length}</b>unsourced arguments dropped</div>
      <div><b>${RUN.docIds.length}</b>verified docs used</div><div><b>${RUN.heldOut.length}</b>items held out</div></div>
      ${a.rejected.length ? `<details><summary>Rejected facts</summary><ul class="points small">${a.rejected.map((r) => `<li>${esc(r.claim)}: <span class="no">${esc(r.reason)}</span></li>`).join("")}</ul></details>` : ""}
      ${a.droppedPoints.length ? `<details><summary>Dropped unsourced arguments</summary><ul class="points small">${a.droppedPoints.map((r) => `<li>[${esc(r.where)}] ${esc(r.text)}</li>`).join("")}</ul></details>` : ""}
    </div>
    <div class="card"><h3>Verified facts (every claim above traces to these)</h3>
      <table><tr><th>Id</th><th>Claim</th><th>Source passage</th><th>Direction</th></tr>
      ${RUN.facts.map((f) => `<tr><td>${chips([f.id])}</td><td>${esc(f.claim)}</td><td class="small">${f.passage_ids.map(esc).join(", ")}</td><td>${esc(f.direction)}</td></tr>`).join("")}</table></div>
    <div class="card"><h3>Feed &amp; verification (${feed.length} items)</h3>
      ${feed.map((d) => `<div class="doc">
        <div><span class="status-pill ${d.status}">${d.status}</span> <span class="t">${esc(d.id)} · ${esc(d.title)}</span> ${used.has(d.id) ? `<span class="flag">used in run</span>` : ""}</div>
        <div class="small muted">${esc(d.publisher)} · tier ${d.trust.tier} (${esc(d.trust.label)}) · ${esc(d.publishedAt.slice(0, 10))} · ${d.addedBy === "user" ? "added by user" : "auto-ingested"} ${d.scope === "MARKET" ? "· market-wide" : ""}
          ${d.url ? `· <a href="${esc(d.url)}" target="_blank" rel="noopener noreferrer">link ↗</a>` : ""}</div>
        <div>${d.flags.map((f) => `<span class="flag ${/injection|coordinated|spoof|hidden/.test(f) ? "danger" : ""}">${esc(f)}</span>`).join("")}</div>
        <ul class="reasons">${d.reasons.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>
        ${d.injection?.length ? `<div class="small no">Blocked instruction: “${esc(d.injection[0])}”</div>` : ""}
        <details><summary>Passages</summary>${d.passages.map((p) => `<div><b>${esc(p.id)}</b> ${esc(p.text)}</div>`).join("")}</details>
      </div>`).join("")}
    </div>`;
}

async function renderPortfolio() {
  const p = await api("/api/portfolio");
  const sec = Object.entries(p.sectors).sort((a, b) => b[1] - a[1]);
  $("#view").innerHTML = `
    <div class="card"><h3>Paper portfolio (simulated, no real money)</h3>
      <div class="kpi"><div><b>${inr(p.equity)}</b>equity</div><div><b>${pct(p.cashPct, 1)}</b>cash</div>
      <div><b>${pct(p.drawdown, 1)}</b>drawdown from peak</div><div><b>${pct(p.var95, 2)}</b>1-day 95% VaR</div></div>
      <p class="small muted">Sizing: quarter-Kelly on forecast edge (only if P(beat) ≥ 54%), scaled to 25% volatility, long-only. Run analyses on several companies to build a diversified book.</p></div>
    <div class="grid2">
      <div class="card"><h3>Risk limits</h3><table>${p.checks.map((c) => `<tr><td>${esc(c.rule)}</td><td>${esc(c.value)}</td><td class="${c.ok ? "ok" : "no"}">${c.ok ? "✓ within" : "✗ breached"}</td></tr>`).join("")}</table></div>
      <div class="card"><h3>Stress tests</h3><table><tr><th>Scenario</th><th class="num">Portfolio impact</th><th></th></tr>
        ${p.stress.map((s) => `<tr><td>${esc(s.name)}<div class="small muted">${esc(s.desc)}</div></td><td class="num">${pct(s.pnlPct, 2)}</td><td class="${s.withinLimit ? "ok" : "no"}">${s.withinLimit ? "within limit" : "breach"}</td></tr>`).join("")}</table></div>
    </div>
    <div class="grid2">
      <div class="card"><h3>Positions</h3><table><tr><th>Stock</th><th>Sector</th><th class="num">Shares</th><th class="num">Value</th><th class="num">Weight</th><th class="num">P(beat)</th></tr>
        ${p.positions.map((x) => `<tr><td>${esc(x.symbol)}</td><td>${esc(x.sector)}</td><td class="num">${x.shares}</td><td class="num">${inr(x.value)}</td><td class="num">${pct(x.weight, 1)}</td><td class="num">${pct(x.probability)}</td></tr>`).join("") || `<tr><td colspan="6" class="muted">No positions yet: the desk only buys when a forecast has a real edge.</td></tr>`}</table></div>
      <div class="card"><h3>Sector exposure</h3>${sec.map(([s, w]) => `<div class="small">${esc(s)} ${pct(w, 1)}<div class="bar" style="width:${Math.min(100, (w / 0.3) * 100)}%"></div></div>`).join("") || `<span class="muted">None</span>`}
        <p class="small muted">Bar = share of the 30% sector cap.</p></div>
    </div>
    <div class="card"><h3>Paper trade log</h3><table><tr><th>Time</th><th>Side</th><th>Stock</th><th class="num">Shares</th><th class="num">Price</th><th>Reason</th></tr>
      ${p.trades.map((t) => `<tr><td class="small">${new Date(t.at).toLocaleString()}</td><td class="${t.side === "BUY" ? "ok" : "no"}">${t.side}</td><td>${esc(t.symbol)}</td><td class="num">${t.shares}</td><td class="num">${inr(t.price)}</td><td class="small">${esc(t.reason)}</td></tr>`).join("") || `<tr><td colspan="6" class="muted">No trades yet</td></tr>`}</table></div>
    <div class="card small muted">${esc(CFG.disclaimer)}</div>`;
}

init();
