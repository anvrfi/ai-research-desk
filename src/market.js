// Live Indian market data via Yahoo Finance (yahoo-finance2). Every number becomes a citable passage
// generated deterministically from the API response, so price/fundamental citations are exact.

import YahooFinance from "yahoo-finance2";
import { BENCHMARK, UNIVERSE } from "./config.js";

const yf = new YahooFinance({ suppressNotices: ["yahooSurvey", "ripHistorical"] });
const cache = new Map();
const TTL = 10 * 60 * 1000;

async function cached(key, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < TTL) return hit.v;
  const v = await fn();
  cache.set(key, { t: Date.now(), v });
  return v;
}

export const meta = (symbol) =>
  UNIVERSE.find((u) => u.symbol === symbol) || { symbol, name: symbol.replace(/\.(NS|BO)$/, ""), sector: "Other" };

const pct = (x, d = 1) => (x == null || Number.isNaN(x) ? "n/a" : `${(x * 100).toFixed(d)}%`);
const inr = (x) => (x == null ? "n/a" : `₹${Number(x).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`);
const day = (d) => new Date(d).toISOString().slice(0, 10);

export async function history(symbol, days = 200) {
  return cached(`h:${symbol}:${days}`, async () => {
    const r = await yf.chart(symbol, { period1: new Date(Date.now() - days * 864e5), interval: "1d" });
    return r.quotes.filter((q) => q.close != null).map((q) => ({ date: q.date, close: q.close }));
  });
}

export async function quote(symbol) {
  return cached(`q:${symbol}`, () => yf.quote(symbol));
}

function ret(series, n) {
  if (series.length <= n) return null;
  const a = series.at(-1 - n).close, b = series.at(-1).close;
  return b / a - 1;
}
function dailyReturns(series) {
  const r = [];
  for (let i = 1; i < series.length; i++) r.push(series[i].close / series[i - 1].close - 1);
  return r;
}
const std = (a) => {
  const m = a.reduce((s, x) => s + x, 0) / (a.length || 1);
  return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, a.length - 1));
};

// Technical/statistical snapshot used both for passages and the risk engine.
export async function stats(symbol) {
  const [s, b] = await Promise.all([history(symbol), history(BENCHMARK.symbol)]);
  const bm = new Map(b.map((q) => [day(q.date), q.close]));
  const aligned = s.filter((q) => bm.has(day(q.date)));
  const rs = dailyReturns(aligned.slice(-127));
  const rb = dailyReturns(aligned.slice(-127).map((q) => ({ close: bm.get(day(q.date)) })));
  const mean = (a) => a.reduce((x, y) => x + y, 0) / (a.length || 1);
  const mS = mean(rs), mB = mean(rb);
  let cov = 0, varB = 0;
  for (let i = 0; i < rs.length; i++) {
    cov += (rs[i] - mS) * (rb[i] - mB);
    varB += (rb[i] - mB) ** 2;
  }
  const last60 = s.slice(-63);
  let peak = -Infinity, mdd = 0;
  for (const q of last60) {
    peak = Math.max(peak, q.close);
    mdd = Math.min(mdd, q.close / peak - 1);
  }
  return {
    last: s.at(-1)?.close, lastDate: s.at(-1)?.date,
    r1w: ret(s, 5), r1m: ret(s, 21), r3m: ret(s, 63), r6m: ret(s, 126),
    b1w: ret(b, 5), b1m: ret(b, 21), b3m: ret(b, 63),
    volAnn: std(rs) * Math.sqrt(252), beta: varB ? cov / varB : 1, mdd3m: mdd,
    sma50: mean(s.slice(-50).map((q) => q.close)), sma20: mean(s.slice(-20).map((q) => q.close)),
    dailyVol: std(rs),
  };
}

// ---------- Source documents (text, before passage splitting) ----------

export async function priceDoc(symbol) {
  const m = meta(symbol);
  const [st, q] = await Promise.all([stats(symbol), quote(symbol).catch(() => ({}))]);
  const d = day(st.lastDate);
  const rel = (a, b) => (a == null || b == null ? "n/a" : `${((a - b) * 100).toFixed(1)} percentage points`);
  const lines = [
    `${m.name} (NSE: ${symbol.replace(".NS", "")}) closed at ${inr(st.last)} on ${d}.`,
    `1-week price return: ${pct(st.r1w)} versus ${pct(st.b1w)} for the NIFTY 50.`,
    `1-month price return: ${pct(st.r1m)} versus ${pct(st.b1m)} for the NIFTY 50, a relative performance of ${rel(st.r1m, st.b1m)}.`,
    `3-month price return: ${pct(st.r3m)} versus ${pct(st.b3m)} for the NIFTY 50, a relative performance of ${rel(st.r3m, st.b3m)}.`,
    `Annualised volatility over the last 6 months: ${pct(st.volAnn)}. Beta to the NIFTY 50 over the same period: ${st.beta.toFixed(2)}.`,
    `Maximum drawdown in the last 3 months: ${pct(st.mdd3m)}.`,
    `The last close is ${st.last > st.sma50 ? "above" : "below"} its 50-day average of ${inr(st.sma50)} and ${st.last > st.sma20 ? "above" : "below"} its 20-day average of ${inr(st.sma20)}.`,
  ];
  if (q.fiftyTwoWeekHigh) lines.push(`52-week range: ${inr(q.fiftyTwoWeekLow)} to ${inr(q.fiftyTwoWeekHigh)}.`);
  return {
    scope: symbol, kind: "price", title: `${m.name}: price & relative performance (as of ${d})`,
    publisher: "Yahoo Finance market data", url: `https://finance.yahoo.com/quote/${symbol}`,
    publishedAt: new Date(st.lastDate).toISOString(), text: lines.join(" "), stats: st,
  };
}

export async function fundamentalsDoc(symbol) {
  const m = meta(symbol);
  const qs = await cached(`f:${symbol}`, () =>
    yf.quoteSummary(symbol, { modules: ["financialData", "defaultKeyStatistics", "summaryDetail"] })
  );
  const f = qs.financialData || {}, k = qs.defaultKeyStatistics || {}, sd = qs.summaryDetail || {};
  const lines = [];
  const add = (cond, s) => cond != null && lines.push(s);
  add(f.revenueGrowth, `Revenue growth (year over year, latest quarter): ${pct(f.revenueGrowth)}.`);
  add(f.earningsGrowth, `Earnings growth (year over year, latest quarter): ${pct(f.earningsGrowth)}.`);
  add(f.profitMargins, `Net profit margin: ${pct(f.profitMargins)}.`);
  add(f.returnOnEquity, `Return on equity: ${pct(f.returnOnEquity)}.`);
  add(f.debtToEquity, `Debt to equity: ${Number(f.debtToEquity).toFixed(1)} (reported as a percentage figure by the data provider).`);
  add(sd.trailingPE, `Trailing price-to-earnings ratio: ${Number(sd.trailingPE).toFixed(1)}.`);
  add(sd.forwardPE ?? k.forwardPE, `Forward price-to-earnings ratio: ${Number(sd.forwardPE ?? k.forwardPE).toFixed(1)}.`);
  add(k.priceToBook, `Price to book: ${Number(k.priceToBook).toFixed(2)}.`);
  add(sd.dividendYield, `Dividend yield: ${pct(sd.dividendYield, 2)}.`);
  add(f.targetMeanPrice, `Mean analyst price target: ${inr(f.targetMeanPrice)} from ${f.numberOfAnalystOpinions ?? "n/a"} analysts; consensus recommendation "${f.recommendationKey ?? "n/a"}".`);
  if (!lines.length) return null;
  return {
    scope: symbol, kind: "fundamentals", title: `${m.name}: reported fundamentals & valuation`,
    publisher: "Yahoo Finance (company financials)", url: `https://finance.yahoo.com/quote/${symbol}/financials`,
    publishedAt: new Date().toISOString(), text: lines.join(" "),
  };
}

export async function newsDocs(symbol) {
  const m = meta(symbol);
  const out = [];
  try {
    const s = await cached(`n:${symbol}`, () => yf.search(m.name, { newsCount: 8, quotesCount: 0 }));
    for (const n of s.news || []) {
      out.push({
        scope: symbol, kind: "news", title: n.title, publisher: n.publisher || "Unknown",
        url: n.link, publishedAt: new Date(n.providerPublishTime || Date.now()).toISOString(),
        text: `${n.title}.`,
      });
    }
  } catch {
    /* news is best effort */
  }
  if (out.length < 3) out.push(...(await googleNews(m.name, symbol)));
  return out;
}

async function googleNews(name, symbol) {
  try {
    const r = await fetch(
      `https://news.google.com/rss/search?q=${encodeURIComponent(`"${name}" when:14d`)}&hl=en-IN&gl=IN&ceid=IN:en`
    );
    if (!r.ok) return [];
    const xml = await r.text();
    return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 6).map(([, it]) => {
      const tag = (t) => (it.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`)) || [, ""])[1].replace(/<!\[CDATA\[|\]\]>/g, "");
      const title = tag("title").replace(/ - [^-]+$/, "");
      return {
        scope: symbol, kind: "news", title, publisher: tag("source") || "Google News",
        url: tag("link"), publishedAt: new Date(tag("pubDate") || Date.now()).toISOString(), text: `${title}.`,
      };
    });
  } catch {
    return [];
  }
}

export async function benchmarkDoc() {
  const st = await (async () => {
    const b = await history(BENCHMARK.symbol);
    return { last: b.at(-1).close, date: b.at(-1).date, r1m: ret(b, 21), r3m: ret(b, 63) };
  })();
  return {
    scope: "MARKET", kind: "price", title: `NIFTY 50 index level (as of ${day(st.date)})`,
    publisher: "Yahoo Finance market data", url: "https://finance.yahoo.com/quote/%5ENSEI",
    publishedAt: new Date(st.date).toISOString(),
    text: `The NIFTY 50 closed at ${st.last.toFixed(1)} on ${day(st.date)}. NIFTY 50 1-month return: ${pct(st.r1m)}. NIFTY 50 3-month return: ${pct(st.r3m)}.`,
  };
}
