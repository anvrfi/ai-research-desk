// One real LLM-backed analysis: node tests/live-run.mjs [SYMBOL.NS]  (needs ANTHROPIC_API_KEY in .env, ~$0.30)
import "dotenv/config";
process.env.DESK_STATE = "data/real-run-state.json";
const { analyze } = await import("../src/pipeline.js");
const { llmEnabled } = await import("../src/llm.js");
console.log("LLM enabled:", llmEnabled());
const sym = process.argv[2] || "HDFCBANK.NS";
const r = await analyze(sym, { onStep: (s) => console.log("-", s) });
console.log(JSON.stringify({
  mode: r.mode, seconds: r.seconds, cost: r.cost, warnings: r.warnings,
  probability: r.forecast.probability, stance: r.verdict.stance, thesis: r.verdict.thesis,
  audit: { proposed: r.citationAudit.factsProposed, accepted: r.citationAudit.factsAccepted, rejected: r.citationAudit.rejected.slice(0, 5), dropped: r.citationAudit.droppedPoints.length },
  debate: Object.fromEntries(["bull","bear","skeptic"].map(k => [k, [r.debate.round1[k].probability_beat_index, r.debate.round2[k].probability_beat_index, r.debate.round2[k].arguments.length]])),
  drivers: r.verdict.key_drivers, risks: r.verdict.key_risks,
  explain: r.explanation.headline, hindi: r.explanation.hindi_summary,
  heldOut: r.heldOut.map(h => `${h.id} ${h.status} ${h.flags}`),
}, null, 2));
