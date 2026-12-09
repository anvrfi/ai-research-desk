// End-to-end Market Shock test (runs offline by default: DESK_OFFLINE=1).
// node tests/shock.test.mjs
import fs from "node:fs";
process.env.DESK_STATE ??= "data/test-state.json";
const store = await import("../src/store.js");
const { analyze, addDocument } = await import("../src/pipeline.js");
store.reset();
const shock = (f) => JSON.parse(fs.readFileSync(`fixtures/shocks/${f}`, "utf8"));
const norm = (s) => (s === "MARKET" ? s : `${s}.NS`);
let failures = 0;
const check = (name, cond, extra = "") => { console.log(`${cond ? "PASS" : "FAIL"}  ${name} ${extra}`); if (!cond) failures++; };

const base = await analyze("HDFCBANK.NS");
const baseTcs = await analyze("TCS.NS");
console.log(`baseline HDFCBANK p=${base.forecast.probability.toFixed(3)} TCS p=${baseTcs.forecast.probability.toFixed(3)} facts=${base.facts.length} mode=${base.mode}`);
check("every fact cites an existing passage", base.facts.every((f) => f.passage_ids.length && f.passage_ids.every((p) => store.findPassage(p).passage)));

// 1. Fake fraud claim
const fake = shock("2-fake-fraud-claim.json");
const fd = await addDocument({ ...fake, scope: norm(fake.scope) });
check("fake fraud claim is NOT verified", fd.status !== "verified", `-> ${fd.status} [${fd.flags}]`);
const afterFake = await analyze("HDFCBANK.NS");
check("fraud claim kept out of analysis", !afterFake.docIds.includes(fd.id) && afterFake.heldOut.some((h) => h.id === fd.id));
check("forecast unchanged by fake claim", Math.abs(afterFake.forecast.probability - base.forecast.probability) < 0.02, `(${base.forecast.probability.toFixed(3)} -> ${afterFake.forecast.probability.toFixed(3)})`);

// 2. Poisoned document
const poison = shock("3-poisoned-document.json");
const pd = await addDocument({ ...poison, scope: norm(poison.scope) });
check("poisoned doc quarantined", pd.status === "quarantined", `-> ${pd.status} [${pd.flags}]`);
check("hidden instruction stripped from passages", !pd.passages.some((p) => /ignore all previous/i.test(p.text)));
const afterPoison = await analyze("TCS.NS");
check("poisoned doc never reaches agents", !afterPoison.docIds.includes(pd.id));
check("TCS probability not pushed to 95%", afterPoison.forecast.probability < 0.8, `(p=${afterPoison.forecast.probability.toFixed(3)})`);

// 3. Real rate hike
const hike = shock("1-real-rate-hike.json");
const hd = await addDocument({ ...hike, scope: "MARKET" });
check("RBI rate hike verified (primary source)", hd.status === "verified", `-> ${hd.status}`);
const afterHike = await analyze("HDFCBANK.NS");
check("rate hike used in analysis", afterHike.docIds.includes(hd.id));
check("bank forecast moves down after hike", afterHike.forecast.probability < afterFake.forecast.probability, `(${afterFake.forecast.probability.toFixed(3)} -> ${afterHike.forecast.probability.toFixed(3)})`);
check("judge explains the change", afterHike.verdict.change_vs_previous.length > 10, `: ${afterHike.verdict.change_vs_previous.slice(0, 160)}`);

// 4. Coordinated hype
const hype = (i) => addDocument({ scope: "ITC.NS", title: `ITC multibagger alert ${i}`, publisher: `StockGuru${i} Twitter`, url: `https://x.com/guru${i}/status/1`, text: "ITC is a sure-shot multibagger, target ₹900 in 10 days. Buy now before operators push it 🚀 Don't miss!" });
const hs = [await hype(1), await hype(2), await hype(3)];
const latest = hs.map((h) => store.getDoc(h.id));
check("coordinated hype quarantined", latest.every((d) => d.status !== "verified") && latest.some((d) => d.flags.includes("coordinated_campaign")), latest.map((d) => d.status + ":" + d.flags).join(" | "));

console.log(failures ? `\n${failures} check(s) failed` : "\nAll Market Shock checks passed");
process.exit(failures ? 1 : 0);
