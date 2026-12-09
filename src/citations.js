// Citation verifier: the last line of defence against hallucination.
// A fact survives only if (a) every cited passage exists in a VERIFIED document given to the agents,
// (b) every number in the claim literally appears in the cited passages, and
// (c) the claim's content words overlap the passage enough to be a faithful restatement.
// Downstream arguments survive only if they reference surviving facts.

import { findPassage } from "./store.js";

const STOP = new Set("the a an and or of to in on for with by at from as is are was were be been its it this that than versus vs over per has have had will would can could its their which while into about after before during".split(" "));
const contentWords = (s) => (String(s).toLowerCase().match(/[a-zऀ-ॿ][a-zऀ-ॿ-]{2,}/g) || []).filter((w) => !STOP.has(w));
const numbers = (s) => (String(s).match(/-?\d[\d,]*(?:\.\d+)?/g) || []).map((n) => n.replace(/,/g, "").replace(/^-/, ""));

export function verifyFacts(rawFacts, allowedDocIds) {
  const accepted = [], rejected = [];
  for (const f of rawFacts || []) {
    const pids = [...new Set((f.passage_ids || []).map(String))];
    const found = pids.map((pid) => ({ pid, ...findPassage(pid) }));
    const bad = found.filter((x) => !x.passage || !allowedDocIds.has(x.doc.id));
    if (!pids.length || bad.length === pids.length) {
      rejected.push({ claim: f.claim, reason: pids.length ? `Cited passage(s) not in verified sources: ${bad.map((b) => b.pid).join(", ")}` : "No citation" });
      continue;
    }
    const good = found.filter((x) => x.passage && allowedDocIds.has(x.doc.id));
    const src = good.map((x) => x.passage.text).join(" ");
    const srcNums = new Set(numbers(src));
    const missing = numbers(f.claim).filter((n) => !srcNums.has(n) && !srcNums.has(String(parseFloat(n))));
    if (missing.length) {
      rejected.push({ claim: f.claim, reason: `Number(s) ${missing.join(", ")} do not appear in cited passage ${good.map((g) => g.pid).join(", ")}` });
      continue;
    }
    const cw = contentWords(f.claim);
    const sw = new Set(contentWords(src));
    const overlap = cw.length ? cw.filter((w) => sw.has(w) || [...sw].some((x) => x.startsWith(w.slice(0, 5)))).length / cw.length : 0;
    if (overlap < 0.35) {
      rejected.push({ claim: f.claim, reason: `Claim not supported by passage wording (overlap ${(overlap * 100).toFixed(0)}%)` });
      continue;
    }
    accepted.push({
      ...f,
      passage_ids: good.map((g) => g.pid),
      importance: Math.max(1, Math.min(5, Math.round(f.importance || 3))),
      support: +overlap.toFixed(2),
    });
  }
  accepted.forEach((f, i) => (f.id = `F${i + 1}`));
  return { accepted, rejected };
}

// Remove fact ids that don't exist; drop points left with no valid source.
export function enforcePoints(points, factIds, dropped, where) {
  const out = [];
  for (const p of points || []) {
    const ids = (p.fact_ids || []).filter((id) => factIds.has(id));
    if (!ids.length) {
      dropped.push({ where, text: p.point, reason: "No valid fact reference (unsourced)" });
      continue;
    }
    out.push({ ...p, fact_ids: ids });
  }
  return out;
}

export function enforceInlineTags(text, factIds) {
  return String(text || "").replace(/\[(F\d+(?:\s*,\s*F\d+)*)\]/g, (m, inner) => {
    const ok = inner.split(/\s*,\s*/).filter((id) => factIds.has(id));
    return ok.length ? `[${ok.join(", ")}]` : "";
  });
}
