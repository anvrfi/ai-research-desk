import "dotenv/config";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import * as store from "./store.js";
import { analyze, addDocument, currentPrices } from "./pipeline.js";
import { snapshot, resetPortfolio } from "./portfolio.js";
import { llmEnabled, usage } from "./llm.js";
import { UNIVERSE, DISCLAIMER, LLM, RISK } from "./config.js";

store.load();
const app = express();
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

app.get("/api/config", (_req, res) =>
  res.json({ universe: UNIVERSE, disclaimer: DISCLAIMER, llm: llmEnabled(), model: LLM.model, risk: RISK, usage })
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
