// In-memory document store with passage-level addressing (D12#p3).
// Every claim the desk makes must cite one of these passage ids.

import fs from "node:fs";
import path from "node:path";

const STATE_FILE = path.resolve(process.env.DESK_STATE || "data/state.json");

const state = {
  seq: 0,
  docs: new Map(), // id -> doc
  runs: [], // analysis runs, newest last
  portfolio: null,
};

export function nextDocId() {
  state.seq += 1;
  return `D${state.seq}`;
}

// Split text into citable passages (1-2 sentences each, max ~320 chars).
export function toPassages(docId, text) {
  const sentences = String(text)
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+(?=[A-Z0-9₹"'(])/)
    .map((s) => s.trim())
    .filter(Boolean);
  const out = [];
  let buf = "";
  for (const s of sentences) {
    if (buf && (buf + " " + s).length > 320) {
      out.push(buf);
      buf = s;
    } else buf = buf ? `${buf} ${s}` : s;
  }
  if (buf) out.push(buf);
  return out.map((t, i) => ({ id: `${docId}#p${i + 1}`, text: t }));
}

export function putDoc(doc) {
  state.docs.set(doc.id, doc);
  persist();
  return doc;
}

export const getDoc = (id) => state.docs.get(id);
export const allDocs = () => [...state.docs.values()];

export function docsFor(symbol) {
  return allDocs().filter((d) => d.scope === symbol || d.scope === "MARKET");
}

export function findPassage(pid) {
  const docId = String(pid).split("#")[0];
  const d = state.docs.get(docId);
  return d ? { doc: d, passage: d.passages.find((p) => p.id === pid) } : { doc: null, passage: null };
}

export function removeDocsWhere(pred) {
  for (const [id, d] of state.docs) if (pred(d)) state.docs.delete(id);
}

export function addRun(run) {
  state.runs.push(run);
  if (state.runs.length > 200) state.runs.shift();
  persist();
}

export const runsFor = (symbol) => state.runs.filter((r) => r.symbol === symbol);
export const lastRun = (symbol) => runsFor(symbol).at(-1) || null;
export const allRuns = () => state.runs;

export const getPortfolio = () => state.portfolio;
export function setPortfolio(p) {
  state.portfolio = p;
  persist();
}

let persistTimer = null;
function persist() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    try {
      fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
      fs.writeFileSync(
        STATE_FILE,
        JSON.stringify({ seq: state.seq, docs: [...state.docs.values()], runs: state.runs, portfolio: state.portfolio })
      );
    } catch {
      /* best effort: hosting disk may be read-only */
    }
  }, 300);
}

export function load() {
  try {
    const raw = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
    state.seq = raw.seq || 0;
    for (const d of raw.docs || []) state.docs.set(d.id, d);
    state.runs = raw.runs || [];
    state.portfolio = raw.portfolio || null;
  } catch {
    /* fresh start */
  }
}

export function reset() {
  state.seq = 0;
  state.docs.clear();
  state.runs = [];
  state.portfolio = null;
  persist();
}

export const save = () => persist();
