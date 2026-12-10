import "dotenv/config";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import * as store from "./store.js";
import { analyze, addDocument, currentPrices } from "./pipeline.js";
import { snapshot, resetPortfolio } from "./portfolio.js";
import { llmEnabled, usage } from "./llm.js";
import { UNIVERSE, DISCLAIMER, LLM, RISK, LANGUAGES, TTS } from "./config.js";
import { synthesize, ttsEnabled, ttsUsage } from "./tts.js";
import { speechFor } from "./speech.js";

store.load();
const app = express();
// Behind a reverse proxy (Render, nginx) set TRUST_PROXY=1 so per-visitor limits see the real IP.
if (process.env.TRUST_PROXY) app.set("trust proxy", Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY);
app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.resolve("public")));

// ---- background jobs so the UI can show live progress ----
const jobs = new Map();
let jobSeq = 0;
function startJob(symbol, force) {
  const id = `J${++jobSeq}`;
  const job = { id, symbol, status: "running", steps: [], startedAt: Date.now(), runId: null, error: null };
  jobs.set(id, job);
  analyze(symbol, { force, onStep: (s) => job.steps.push({ s, t: Date.now() - job.startedAt }) })
    .then((run) => Object.assign(job, { status: "done", runId: run.id }))
    .catch((e) => Object.assign(job, { status: "error", error: e.message }));
  return job;
}

const validSymbol = (s) => /^[A-Z0-9&^.\-]{1,20}$/.test(s || "");
const normSymbol = (s) => {
  s = String(s || "").trim().toUpperCase();
  return s && !s.includes(".") && !s.startsWith("^") ? `${s}.NS` : s;
};

const ttsConfig = () => ({
  provider: ttsEnabled() ? "gnani" : "browser",
  voice: TTS.voice,
  model: TTS.model,
  languages: Object.entries(LANGUAGES).map(([code, l]) => ({ code, name: l.name, native: l.native, needsLlm: l.source === "translation" })),
  usage: ttsUsage,
});

app.get("/api/config", (_req, res) =>
  res.json({ universe: UNIVERSE, disclaimer: DISCLAIMER, llm: llmEnabled(), model: LLM.model, risk: RISK, usage, tts: ttsConfig() })
);

app.post("/api/analyze", (req, res) => {
  const symbol = normSymbol(req.body?.symbol);
  if (!validSymbol(symbol)) return res.status(400).json({ error: "Invalid symbol" });
  res.json(startJob(symbol, !!req.body?.force));
});

app.get("/api/jobs/:id", (req, res) => {
  const j = jobs.get(req.params.id);
  j ? res.json(j) : res.status(404).json({ error: "No such job" });
});

app.get("/api/runs", (req, res) => {
  const sym = req.query.symbol && normSymbol(req.query.symbol);
  const runs = (sym ? store.runsFor(sym) : store.allRuns()).map((r) => ({
    id: r.id, at: r.at, symbol: r.symbol, name: r.meta.name, probability: r.forecast.probability,
    direction: r.forecast.direction, delta: r.delta, mode: r.mode,
  }));
  res.json(runs.reverse());
});

app.get("/api/runs/:id", (req, res) => {
  const r = store.allRuns().find((x) => x.id === req.params.id);
  r ? res.json(r) : res.status(404).json({ error: "No such run" });
});

// The feed: everything ingested, with verification status. Passages included for citation lookups.
app.get("/api/feed", (req, res) => {
  const sym = req.query.symbol && normSymbol(req.query.symbol);
  const docs = store.allDocs().filter((d) => !d.superseded && (!sym || d.scope === sym || d.scope === "MARKET"));
  res.json(docs.reverse().map(publicDoc));
});

app.get("/api/docs/:id", (req, res) => {
  const d = store.getDoc(req.params.id);
  d ? res.json(publicDoc(d)) : res.status(404).json({ error: "No such document" });
});

function publicDoc(d) {
  const { stats, guard, ...rest } = d;
  return { ...rest, hidden: guard?.hidden || [], injection: guard?.injection || [], llmScreen: guard?.llm || null };
}

// Judges add an item to the feed (then re-run analysis).
app.post("/api/feed", async (req, res) => {
  const b = req.body || {};
  if (!b.text || String(b.text).length < 5) return res.status(400).json({ error: "text is required" });
  const scope = b.scope === "MARKET" || !b.scope ? "MARKET" : normSymbol(b.scope);
  const doc = await addDocument({ ...b, scope, kind: b.kind || (scope === "MARKET" ? "macro" : "news") }, "user");
  res.json(publicDoc(doc));
});

// ---- Voice: the server only speaks text from runs it produced, never free text, so the
// voice credit cannot be spent on arbitrary input. Per-visitor limit on top of the daily cap.
const voiceHits = new Map();
function voiceLimit(req, res, next) {
  const now = Date.now(), windowMs = 10 * 60e3, max = 40;
  const hits = (voiceHits.get(req.ip) || []).filter((t) => now - t < windowMs);
  if (hits.length >= max) return res.status(429).json({ error: "Too many voice requests; try again in a few minutes" });
  hits.push(now);
  voiceHits.set(req.ip, hits);
  if (voiceHits.size > 5000) voiceHits.clear();
  next();
}
const findRun = (id) => store.allRuns().find((x) => x.id === id);
const sendError = (res, e) => res.status(e.status || 500).json({ error: e.message });

// Text the desk will speak for a run in a language (translates on demand for regional languages).
app.post("/api/speech", voiceLimit, async (req, res) => {
  const run = findRun(req.body?.runId);
  if (!run) return res.status(404).json({ error: "No such run" });
  try {
    res.json(await speechFor(run, req.body?.lang));
  } catch (e) {
    sendError(res, e);
  }
});

// Audio (mp3) for a run in a language, through Gnani. The browser falls back to its own voice on error.
app.post("/api/tts", voiceLimit, async (req, res) => {
  if (!ttsEnabled()) return res.status(503).json({ error: "Server voice is not configured" });
  const run = findRun(req.body?.runId);
  if (!run) return res.status(404).json({ error: "No such run" });
  try {
    const { text } = await speechFor(run, req.body?.lang);
    const { audio, cached } = await synthesize(text, req.body.lang);
    res.set({ "Content-Type": "audio/mpeg", "Cache-Control": "private, max-age=86400", "X-TTS-Cached": cached ? "1" : "0" }).send(audio);
  } catch (e) {
    if (!e.status || e.status >= 500) console.warn("tts:", e.message);
    sendError(res, e);
  }
});

app.get("/api/shocks", (_req, res) => {
  const dir = path.resolve("fixtures/shocks");
  const items = fs.readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => ({ file: f, ...JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) }));
  res.json(items);
});

app.get("/api/portfolio", (_req, res) => res.json(snapshot(currentPrices())));
app.post("/api/portfolio/reset", (_req, res) => {
  resetPortfolio();
  res.json({ ok: true });
});

app.post("/api/reset", (_req, res) => {
  store.reset();
  res.json({ ok: true });
});

const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`AI Research Desk on http://localhost:${port}  (LLM: ${llmEnabled() ? LLM.model : "offline mode"})`));
