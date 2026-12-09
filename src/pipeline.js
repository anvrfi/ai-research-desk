// Orchestration: ingest -> verify -> research -> debate -> judge -> cite-check -> explain -> portfolio.

import * as store from "./store.js";
import * as market from "./market.js";
import { sanitize, detectInjection, trustOf, evaluate, SCREEN_SCHEMA, SCREEN_SYSTEM } from "./guard.js";
import { analyst, debateRound, judge, explainer } from "./agents.js";
import { verifyFacts, enforcePoints, enforceInlineTags } from "./citations.js";
import { rebalance } from "./portfolio.js";
import { callJSON, llmEnabled, usage } from "./llm.js";
import { DISCLAIMER, RATE_SENSITIVITY, LLM, UNIVERSE } from "./config.js";

const lastFetch = new Map();

// ---------- Ingestion ----------
export async function addDocument(input, addedBy = "user") {
  const raw = String(input.text || "");
  const { text, hidden } = sanitize(raw);
  const titleClean = sanitize(input.title || text.slice(0, 80)).text;
  const hiddenText = hidden.join(" ");
  const injection = [...detectInjection(`${titleClean}. ${text}`), ...detectInjection(hiddenText)];
  const trust = trustOf({ publisher: input.publisher || "", url: input.url || "" });
  const id = store.nextDocId();
  const doc = {
    id, scope: input.scope || "MARKET", kind: input.kind || "news", title: titleClean || "(untitled)",
    publisher: sanitize(input.publisher || "Unknown").text, url: input.url || "",
    publishedAt: input.publishedAt ? new Date(input.publishedAt).toISOString() : new Date().toISOString(),
    addedBy, addedAt: new Date().toISOString(), trust,
    passages: store.toPassages(id, text || titleClean),
    guard: { hidden, injection, baseFlags: trust.flags, llm: null },
  };
  // Second-layer LLM screen for judge/user-added content (catches paraphrased injections).
  if (addedBy === "user" && llmEnabled()) {
    try {
      const s = await callJSON({
        tag: "screen", effort: "low", maxTokens: 4000, system: SCREEN_SYSTEM, schema: SCREEN_SCHEMA,
        user: `<untrusted_document>\nTitle: ${input.title || ""}\nPublisher: ${input.publisher || ""}\nURL: ${input.url || ""}\n${raw}\n</untrusted_document>`,
      });
      doc.guard.llm = s;
      if (s.contains_instructions_to_ai && !injection.length) doc.guard.injection.push(`(LLM screen) ${s.instruction_excerpt}`.slice(0, 220));
    } catch (e) {
      doc.guard.llmError = e.message;
    }
  }
  Object.assign(doc, evaluate(doc));
  store.putDoc(doc);
  reevaluateScope(doc.scope);
  return store.getDoc(doc.id);
}

function reevaluateScope(scope) {
  for (const d of store.allDocs()) if (!d.superseded && (scope === "MARKET" || d.scope === scope || d.scope === "MARKET")) Object.assign(d, evaluate(d));
}

async function refreshMarket(symbol, force) {
  if (!force && Date.now() - (lastFetch.get(symbol) || 0) < 10 * 60e3) return;
  const supersede = (pred) => store.allDocs().filter((d) => d.addedBy === "system" && !d.superseded && pred(d)).forEach((d) => (d.superseded = true));
  const [price, fund, news, bench] = await Promise.all([
    market.priceDoc(symbol),
    market.fundamentalsDoc(symbol).catch(() => null),
    market.newsDocs(symbol),
    market.benchmarkDoc().catch(() => null),
  ]);
  supersede((d) => d.scope === symbol && (d.kind === "price" || d.kind === "fundamentals"));
  if (bench) supersede((d) => d.scope === "MARKET" && d.kind === "price");
  for (const d of [price, fund, bench].filter(Boolean)) await addDocument(d, "system");
  const seen = new Set(store.allDocs().filter((d) => d.scope === symbol).map((d) => d.url || d.title));
  for (const n of news) if (!seen.has(n.url || n.title)) await addDocument(n, "system");
  lastFetch.set(symbol, Date.now());
}

// ---------- Quant baseline ----------
function quantBaseline(stats, sector, macroDocs) {
  const rel1m = (stats.r1m ?? 0) - (stats.b1m ?? 0);
  const rel3m = (stats.r3m ?? 0) - (stats.b3m ?? 0);
  let adj = Math.max(-0.08, Math.min(0.08, 0.6 * rel1m + 0.3 * rel3m));
  const parts = [`momentum ${adj >= 0 ? "+" : ""}${(adj * 100).toFixed(1)} pts (1m rel ${(rel1m * 100).toFixed(1)}%, 3m rel ${(rel3m * 100).toFixed(1)}%)`];
  const macroText = macroDocs.map((d) => `${d.title} ${d.passages.map((p) => p.text).join(" ")}`).join(" ");
  const hike = /\b(hike[sd]?|rais(es|ed|ing)|increase[sd]?)\b[^.]{0,60}\b(repo|policy|interest) rate|\b(repo|policy|interest) rate[^.]{0,60}\b(hike[sd]?|rais(es|ed)|increase[sd]?|up)\b/i.test(macroText);
  const cut = /\b(cut[s]?|lower(s|ed)?|reduce[sd]?)\b[^.]{0,60}\b(repo|policy|interest) rate|\b(repo|policy|interest) rate[^.]{0,60}\b(cut|lowered|reduced|down)\b/i.test(macroText);
  if (hike || cut) {
    const rel = ((RATE_SENSITIVITY[sector] ?? RATE_SENSITIVITY.Market) - RATE_SENSITIVITY.Market) / 100; // relative to index
    const m = (hike ? 1 : -1) * rel * 2;
    adj += m;
    parts.push(`rate ${hike ? "hike" : "cut"} sector tilt ${m >= 0 ? "+" : ""}${(m * 100).toFixed(1)} pts (${sector})`);
  }
  return { probability: Math.max(0.3, Math.min(0.7, 0.5 + adj)), explain: `base 50% ${parts.join("; ")}`, rateEvent: hike ? "hike" : cut ? "cut" : null };
}

// ---------- Full analysis ----------
export async function analyze(symbol, { force = false, onStep = () => {} } = {}) {
  const t0 = Date.now();
  const u0 = { ...usage };
  const meta = market.meta(symbol);
  onStep("Fetching live market data, fundamentals and news");
  await refreshMarket(symbol, force);
  reevaluateScope(symbol);

  const scopeDocs = store.docsFor(symbol).filter((d) => !d.superseded);
  const verified = scopeDocs
    .filter((d) => d.status === "verified")
    .sort((a, b) => (b.scope === "MARKET") - (a.scope === "MARKET") || (b.addedBy === "user") - (a.addedBy === "user") || new Date(b.publishedAt) - new Date(a.publishedAt))
    .slice(0, 24);
  const heldOut = scopeDocs.filter((d) => d.status !== "verified").map((d) => ({ id: d.id, status: d.status, flags: d.flags, reasons: d.reasons, title: d.title, publisher: d.publisher }));
  const priceDoc = verified.find((d) => d.scope === symbol && d.kind === "price") || scopeDocs.find((d) => d.kind === "price");
  const stats = priceDoc?.stats || (await market.stats(symbol));
  const previous = store.lastRun(symbol);
  const prevDocIds = new Set(previous?.docIds || []);
  const newDocIds = verified.filter((d) => !prevDocIds.has(d.id) && d.addedBy === "user").map((d) => d.id);

  const ctx = {
    symbol, meta, docs: verified, heldOut, stats, newDocIds,
    quant: quantBaseline(stats, meta.sector, verified.filter((d) => d.scope === "MARKET")),
    previous: previous && { at: previous.at, stance: previous.verdict.stance, probability: previous.verdict.probability_beat_index, thesis: previous.verdict.thesis },
  };

  onStep("Analyst extracting cited facts from verified sources");
  const allowed = new Set(verified.map((d) => d.id));
  const { accepted, rejected } = verifyFacts(await analyst(ctx), allowed);
  ctx.facts = accepted;
  const factIds = new Set(accepted.map((f) => f.id));
  const dropped = [];

  onStep("Debate round 1: Bull, Bear and Risk Skeptic opening arguments");
  const roles = ["bull", "bear", "skeptic"];
  const clean = (a, r, round) => ({
    ...a,
    probability_beat_index: Math.max(0.01, Math.min(0.99, Number(a.probability_beat_index) || 0.5)),
    arguments: enforcePoints(a.arguments, factIds, dropped, `${r} r${round}`),
    rebuttals: enforcePoints(a.rebuttals, factIds, dropped, `${r} r${round} rebuttal`),
  });
  const r1 = Object.fromEntries(await Promise.all(roles.map(async (r) => [r, clean(await debateRound(ctx, r, 1), r, 1)])));
  onStep("Debate round 2: rebuttals and updated probabilities");
  const r2 = Object.fromEntries(await Promise.all(roles.map(async (r) => [r, clean(await debateRound(ctx, r, 2, r1), r, 2)])));
  const debate = { round1: r1, round2: r2 };

  onStep("Judge weighing the debate and committing to a forecast");
  const v = await judge(ctx, debate);
  v.probability_beat_index = Math.max(0.05, Math.min(0.95, Number(v.probability_beat_index) || 0.5));
  v.key_drivers = enforcePoints(v.key_drivers, factIds, dropped, "judge driver");
  v.key_risks = enforcePoints(v.key_risks, factIds, dropped, "judge risk");

  onStep("Explaining in plain language (English + Hindi)");
  const ex = await explainer(ctx, v);
  ex.plain_english = enforceInlineTags(ex.plain_english, factIds);
  ex.what_it_means_for_you = enforceInlineTags(ex.what_it_means_for_you, factIds);

  onStep("Updating the risk-managed paper portfolio");
  const run = {
    id: `R${store.allRuns().length + 1}-${symbol.replace(".NS", "")}`,
    at: new Date().toISOString(), symbol, meta, mode: llmEnabled() ? `LLM (${LLM.model})` : "offline rule-based",
    forecast: {
      question: `Will ${meta.name} beat the NIFTY 50 over the next 4 weeks?`,
      probability: v.probability_beat_index, direction: v.stance, horizonWeeks: 4, benchmark: "NIFTY 50",
      resolvesOn: new Date(Date.now() + 28 * 864e5).toISOString().slice(0, 10),
      startPrice: stats.last,
    },
    verdict: v, explanation: ex, debate, facts: accepted,
    citationAudit: { factsProposed: accepted.length + rejected.length, factsAccepted: accepted.length, rejected, droppedPoints: dropped },
    heldOut, docIds: verified.map((d) => d.id), newDocIds, quant: ctx.quant,
    previous: ctx.previous, delta: previous ? v.probability_beat_index - previous.verdict.probability_beat_index : null,
    stats, disclaimer: DISCLAIMER, warnings: ctx.warnings || [],
    cost: { calls: usage.calls - u0.calls, inputTokens: usage.input - u0.input, outputTokens: usage.output - u0.output, usd: +(usage.usd - u0.usd).toFixed(4) },
    seconds: 0,
  };
  store.addRun(run);

  // Rebalance across the latest forecast for every covered name.
  const latest = UNIVERSE.map((u) => store.lastRun(u.symbol)).filter(Boolean);
  const extra = store.lastRun(symbol);
  if (!latest.includes(extra)) latest.push(extra);
  const prices = Object.fromEntries(latest.map((r) => [r.symbol, r.stats.last]));
  run.portfolioUpdate = rebalance(
    latest.map((r) => ({ symbol: r.symbol, sector: r.meta.sector, probability: r.forecast.probability, stance: r.forecast.direction, volAnn: r.stats.volAnn, beta: r.stats.beta, runId: r.id })),
    prices
  );
  run.seconds = +((Date.now() - t0) / 1000).toFixed(1);
  store.save(); // persist the run with its portfolio update
  return run;
}

export function currentPrices() {
  return Object.fromEntries(store.allRuns().map((r) => [r.symbol, r.stats.last]));
}
