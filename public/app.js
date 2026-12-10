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
const isPhone = () => matchMedia("(max-width: 767px)").matches;
const isDesktop = () => matchMedia("(min-width: 1024px)").matches;
const CLOSE_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>`;

// Table that becomes stacked cards on narrow screens. cols: [{ h, cls, lead, long }]; a cell is html or { html, cls }.
const tbl = (cols, rows, empty = "None") => `<table class="rtable${cols.length >= 5 ? " wide" : ""}"><thead><tr>${cols.map((c) => `<th${c.cls ? ` class="${c.cls}"` : ""}>${c.h}</th>`).join("")}</tr></thead><tbody>${
  rows.length
    ? rows.map((r) => `<tr>${r.map((cell, i) => {
        const c = cols[i], v = typeof cell === "object" && cell !== null ? cell : { html: cell };
        const cls = [c.cls, c.lead && "lead", c.long && "long", v.cls].filter(Boolean).join(" ");
        return `<td data-label="${esc(c.h.replace(/<[^>]+>/g, ""))}"${cls ? ` class="${cls}"` : ""}>${v.html}</td>`;
      }).join("")}</tr>`).join("")
    : `<tr><td colspan="${cols.length}" class="muted">${empty}</td></tr>`
}</tbody></table>`;

// ---------- drawer (feed + history, below 1024px) ----------
let drawerReturn = null;
function openDrawer() {
  if (isDesktop()) return;
  drawerReturn = document.activeElement;
  $("#drawer").classList.add("open");
  $("#scrim").hidden = false;
  document.body.classList.add("drawer-open");
  $("#menuBtn").setAttribute("aria-expanded", "true");
  $("#drawerClose").focus();
}
function closeDrawer() {
  if (!$("#drawer").classList.contains("open")) return;
  $("#drawer").classList.remove("open");
  $("#scrim").hidden = true;
  document.body.classList.remove("drawer-open");
  $("#menuBtn").setAttribute("aria-expanded", "false");
  drawerReturn?.focus?.();
}
const hidePop = () => $("#pop").classList.add("hidden");
document.addEventListener("keydown", (e) => { if (e.key === "Escape") { hidePop(); closeDrawer(); } });
matchMedia("(min-width: 1024px)").addEventListener("change", (e) => { if (e.matches) closeDrawer(); });
// Scroll the analysis into view on phones and tablets, where it sits below the picker.
const showContent = () => { const c = $(".content"); if (!isDesktop() && c.getBoundingClientRect().top < 0 || (!isDesktop() && c.getBoundingClientRect().top > innerHeight * 0.6)) c.scrollIntoView({ behavior: "smooth", block: "start" }); };
const docCache = new Map();

async function init() {
  CFG = await api("/api/config");
  $("#disclaimer").textContent = "⚠ " + CFG.disclaimer;
  $("#disclaimerMore").onclick = (e) => {
    const open = $("#disclaimerBar").classList.toggle("expanded");
    e.currentTarget.textContent = open ? "Show less" : "Read more";
    e.currentTarget.setAttribute("aria-expanded", String(open));
  };
  $("#menuBtn").onclick = openDrawer;
  $("#drawerClose").onclick = closeDrawer;
  $("#scrim").onclick = closeDrawer;
  $("#mode").textContent = CFG.llm ? `Agents: ${CFG.model}` : "Offline rule-based mode (no API key)";
  updateCost(CFG);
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
  $("#tabs").onclick = (e) => {
    const b = e.target.closest("[data-tab]");
    if (!b) return;
    TAB = b.dataset.tab;
    hidePop();
    render();
    showContent();
  };
  document.addEventListener("click", (e) => { if (!e.target.closest(".cite") && !e.target.closest(".pop")) hidePop(); });
  loadHistory();
}

function updateCost(cfg) {
  const u = cfg?.usage, t = cfg?.tts?.usage;
  if (!u) return;
  const voice = cfg.tts?.provider === "gnani" && t?.chars ? ` · Voice ${t.chars.toLocaleString("en-IN")} chars ≈₹${t.inr.toFixed(2)}` : "";
  $("#cost").textContent = `LLM calls ${u.calls} · ≈${(u.usd || 0).toFixed(3)}${voice}`;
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
    showContent();
    updateCost(await api("/api/config"));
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
  $("#history").innerHTML = runs.map((r) => `<li data-id="${r.id}" tabindex="0" role="button"><span>${esc(r.name)} <span class="muted">${new Date(r.at).toLocaleTimeString()}</span></span><b>${pct(r.probability)} ${r.delta != null ? `<span class="${r.delta >= 0 ? "ok" : "no"}">${r.delta >= 0 ? "▲" : "▼"}${Math.abs(r.delta * 100).toFixed(0)}</span>` : ""}</b></li>`).join("") || `<li class="muted">No runs yet</li>`;
  const pick = async (li) => { closeDrawer(); await openRun(li.dataset.id); showContent(); };
  $("#history").onclick = (e) => { const li = e.target.closest("li[data-id]"); if (li) pick(li); };
  $("#history").onkeydown = (e) => { const li = e.target.closest("li[data-id]"); if (li && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); pick(li); } };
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
    $("#rerun").onclick = () => { if (d.scope !== "MARKET") { $("#symbol").value = d.scope; $("#customSymbol").value = ""; } closeDrawer(); $("#picker").scrollIntoView({ behavior: "smooth" }); run(false); };
  } catch (e) {
    $("#addResult").innerHTML = `<div class="result no">${esc(e.message)}</div>`;
  } finally {
    $("#addBtn").disabled = false;
  }
}

// ---------- citations ----------
const factById = (id) => RUN.facts.find((f) => f.id === id);
const chips = (ids) => (ids || []).map((id) => `<span class="cite" data-f="${esc(id)}" role="button" tabindex="0" aria-label="Show source for ${esc(id)}">${esc(id)}</span>`).join("");
const inlineCites = (text) => esc(text).replace(/\[(F\d+(?:,\s*F\d+)*)\]/g, (_, ids) => chips(ids.split(/,\s*/)));

document.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target.matches?.(".cite")) { e.preventDefault(); e.target.click(); } });
document.addEventListener("click", (e) => {
  if (e.target.closest("#popClose")) return hidePop();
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
  pop.innerHTML = `<div class="pop-head"><b>Source for ${esc(f.id)}</b><button class="icon-btn" id="popClose" aria-label="Close source">${CLOSE_ICON}</button></div><div><b>${esc(f.id)}</b>: ${esc(f.claim)}</div><div class="small muted">support score ${f.support} · ${esc(f.category)} · ${esc(f.direction)}</div><hr>${html}`;
  pop.classList.remove("hidden");
  pop.scrollTop = 0;
  if (isPhone()) { pop.style.left = pop.style.top = ""; return; } // bottom sheet (CSS)
  const r = c.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
  pop.style.left = Math.max(12, Math.min(innerWidth - w - 12, r.left)) + "px";
  const below = r.bottom + 6, above = r.top - h - 6;
  pop.style.top = (below + h <= innerHeight - 12 || above < 12 ? Math.max(12, Math.min(below, innerHeight - h - 12)) : above) + "px";
});

// ---------- views ----------
function render() {
  document.querySelectorAll("#tabs button").forEach((b) => { const on = b.dataset.tab === TAB; b.classList.toggle("active", on); b.setAttribute("aria-selected", String(on)); });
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
  const langs = CFG.tts?.languages || [{ code: "en-IN", name: "English", native: "English" }, { code: "hi-IN", name: "Hindi", native: "हिंदी" }];
  const off = (l) => l.needsLlm && !CFG.llm;
  const opts = langs.map((l) => `<option value="${l.code}" ${off(l) ? "disabled" : ""} ${l.code === VOICE.lang ? "selected" : ""}>${esc(l.native)}${l.native !== l.name ? ` · ${esc(l.name)}` : ""}${off(l) ? " (needs AI agents)" : ""}</option>`).join("");
  const by = CFG.tts?.provider === "gnani" ? `Voice: Gnani Vachana (${esc(CFG.tts.voice)})` : "Voice: your browser's built-in speech";
  $("#view").innerHTML = `
    <div class="card"><h2 style="margin-top:0">${esc(x.headline)}</h2>
      <p>${inlineCites(x.plain_english)}</p>
      <h3>What this means for you</h3><p>${inlineCites(x.what_it_means_for_you)}</p>
      <div class="row voice"><label class="small muted" for="voiceLang">Listen in</label><select id="voiceLang">${opts}</select>
        <button id="listen" class="primary">🔊 Listen</button><button id="stop">Stop</button></div>
      <div id="voiceStatus" class="small muted">${by}</div>
    </div>
    <div class="card hidden" id="translationCard"><h3 id="translationTitle"></h3><p id="translationText" class="hindi"></p>
      <div class="small muted">Translated by AI from the English explanation above. Every number was checked against the English text.</div></div>
    <div class="card"><h3>हिंदी में सारांश</h3><p class="hindi">${inlineCites(x.hindi_summary)}</p></div>
    <div class="card"><h3>Words you might not know</h3><table>${x.glossary.map((g) => `<tr><th>${esc(g.term)}</th><td>${esc(g.meaning)}</td></tr>`).join("")}</table></div>
    <div class="card small muted">${esc(RUN.disclaimer)}</div>`;
  const t = RUN.translations?.[VOICE.lang];
  if (t) showTranslation(VOICE.lang, t.summary);
  $("#voiceLang").onchange = (e) => {
    VOICE.lang = e.target.value;
    const tr = RUN.translations?.[VOICE.lang];
    tr ? showTranslation(VOICE.lang, tr.summary) : $("#translationCard").classList.add("hidden");
  };
  $("#listen").onclick = listen;
  $("#stop").onclick = stopVoice;
}

// ---------- voice ----------
// Server voice (Gnani) when configured; otherwise, or if it fails, the browser's own speech synthesis.
const VOICE = { lang: "en-IN", audio: new Audio(), urls: new Map() };
const langInfo = (code) => (CFG.tts?.languages || []).find((l) => l.code === code) || { code, name: code, native: code };
const voiceStatus = (m) => { const el = $("#voiceStatus"); if (el) el.textContent = m; };

function stopVoice() {
  VOICE.audio.pause();
  if ("speechSynthesis" in window) speechSynthesis.cancel();
}

function showTranslation(lang, text) {
  const card = $("#translationCard");
  if (!card) return;
  const l = langInfo(lang);
  $("#translationTitle").textContent = `Summary in ${l.native} (${l.name})`;
  $("#translationText").textContent = text;
  $("#translationText").lang = lang.slice(0, 2);
  card.classList.remove("hidden");
}

// A short silent clip played inside the click handler, so browsers allow the real audio to start
// later, after the (possibly slow) translation and synthesis requests finish.
let SILENCE = null;
function silentWav() {
  if (SILENCE) return SILENCE;
  const n = 800, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); str(8, "WAVE"); str(12, "fmt "); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 8000, true); v.setUint32(28, 16000, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, "data"); v.setUint32(40, n * 2, true);
  return (SILENCE = URL.createObjectURL(new Blob([buf], { type: "audio/wav" })));
}

function browserSpeak(text, lang) {
  if (!("speechSynthesis" in window)) return false;
  const voices = speechSynthesis.getVoices();
  const v = voices.find((x) => x.lang === lang) || voices.find((x) => x.lang.startsWith(lang.slice(0, 2)));
  // English and Hindi can use the browser default; other languages need a matching installed voice.
  if (!v && !["en-IN", "hi-IN"].includes(lang)) return false;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = lang;
  if (v) u.voice = v;
  u.rate = 0.95;
  speechSynthesis.speak(u);
  return true;
}

async function listen() {
  const lang = $("#voiceLang").value, runId = RUN.id, key = `${runId}|${lang}`, l = langInfo(lang);
  const btn = $("#listen");
  stopVoice();
  const gnani = CFG.tts?.provider === "gnani";
  if (gnani && !VOICE.urls.has(key)) { VOICE.audio.src = silentWav(); VOICE.audio.play().catch(() => {}); }
  btn.disabled = true;
  let note = "";
  try {
    voiceStatus(l.needsLlm && !RUN.translations?.[lang] ? `Translating into ${l.name}…` : "Preparing…");
    const sp = await api("/api/speech", { runId, lang });
    if (sp.display) {
      RUN.translations = { ...RUN.translations, [lang]: { summary: sp.display } };
      if (RUN.id === runId) showTranslation(lang, sp.display);
    }
    if (gnani) {
      try {
        let url = VOICE.urls.get(key);
        if (!url) {
          voiceStatus(`Generating the ${l.name} voice…`);
          const r = await fetch("/api/tts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ runId, lang }) });
          if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText);
          url = URL.createObjectURL(await r.blob());
          VOICE.urls.set(key, url);
          api("/api/config").then(updateCost).catch(() => {});
        }
        VOICE.audio.src = url;
        try {
          await VOICE.audio.play();
          voiceStatus(`Playing in ${l.name} · Gnani Vachana voice (${CFG.tts.voice})`);
        } catch {
          voiceStatus("The voice is ready: press Listen again to play it.");
        }
        return;
      } catch (e) {
        note = `Server voice unavailable (${e.message}). `;
      }
    }
    voiceStatus(browserSpeak(sp.text, lang) ? `${note}Playing in ${l.name} · your browser's voice` : `${note}Your browser has no ${l.name} voice installed.`);
  } catch (e) {
    voiceStatus(`Could not prepare the ${l.name} read-out: ${e.message}`);
  } finally {
    btn.disabled = false;
  }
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
      ${tbl([{ h: "Id", lead: true }, { h: "Claim", long: true }, { h: "Source passage", cls: "small" }, { h: "Direction" }], RUN.facts.map((f) => [chips([f.id]), esc(f.claim), f.passage_ids.map(esc).join(", "), esc(f.direction)]))}</div>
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
      <div class="card"><h3>Risk limits</h3>${tbl([{ h: "Rule", lead: true }, { h: "Current" }, { h: "Status" }], p.checks.map((c) => [esc(c.rule), esc(c.value), { html: c.ok ? "✓ within" : "✗ breached", cls: c.ok ? "ok" : "no" }]))}</div>
      <div class="card"><h3>Stress tests</h3>${tbl([{ h: "Scenario", lead: true }, { h: "Portfolio impact", cls: "num" }, { h: "Result" }], p.stress.map((s) => [`${esc(s.name)}<div class="small muted">${esc(s.desc)}</div>`, pct(s.pnlPct, 2), { html: s.withinLimit ? "within limit" : "breach", cls: s.withinLimit ? "ok" : "no" }]))}</div>
    </div>
    <div class="grid2">
      <div class="card"><h3>Positions</h3>${tbl([{ h: "Stock", lead: true }, { h: "Sector" }, { h: "Shares", cls: "num" }, { h: "Value", cls: "num" }, { h: "Weight", cls: "num" }, { h: "P(beat)", cls: "num" }], p.positions.map((x) => [esc(x.symbol), esc(x.sector), x.shares, inr(x.value), pct(x.weight, 1), pct(x.probability)]), "No positions yet: the desk only buys when a forecast has a real edge.")}</div>
      <div class="card"><h3>Sector exposure</h3>${sec.map(([s, w]) => `<div class="small">${esc(s)} ${pct(w, 1)}<div class="bar" style="width:${Math.min(100, (w / 0.3) * 100)}%"></div></div>`).join("") || `<span class="muted">None</span>`}
        <p class="small muted">Bar = share of the 30% sector cap.</p></div>
    </div>
    <div class="card"><h3>Paper trade log</h3>${tbl([{ h: "Stock", lead: true }, { h: "Side" }, { h: "Shares", cls: "num" }, { h: "Price", cls: "num" }, { h: "Time", cls: "small" }, { h: "Reason", cls: "small", long: true }], p.trades.map((t) => [esc(t.symbol), { html: t.side, cls: t.side === "BUY" ? "ok" : "no" }, t.shares, inr(t.price), new Date(t.at).toLocaleString(), esc(t.reason)]), "No trades yet")}</div>
    <div class="card small muted">${esc(CFG.disclaimer)}</div>`;
}

init();
