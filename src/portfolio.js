// Paper portfolio with hard risk limits and stress tests. Paper trades only: there is no broker integration.
// Sizing: quarter-Kelly on forecast edge, volatility-scaled, long-only (sensible for first-time investors),
// then position cap, sector cap, minimum cash, and a drawdown circuit-breaker.

import { RISK, RATE_SENSITIVITY } from "./config.js";
import { getPortfolio, setPortfolio } from "./store.js";

function fresh() {
  return {
    cash: RISK.startingCapital, positions: {}, trades: [], equityHistory: [], peak: RISK.startingCapital,
    createdAt: new Date().toISOString(),
  };
}

export function portfolio() {
  let p = getPortfolio();
  if (!p) {
    p = fresh();
    setPortfolio(p);
  }
  return p;
}

export function resetPortfolio() {
  setPortfolio(fresh());
}

const equityOf = (p, prices) =>
  p.cash + Object.entries(p.positions).reduce((s, [sym, pos]) => s + pos.shares * (prices[sym] ?? pos.lastPrice), 0);

// targets: [{symbol, sector, probability, stance, volAnn, beta, price, runId}]
export function rebalance(targets, prices) {
  const p = portfolio();
  for (const [sym, pos] of Object.entries(p.positions)) if (prices[sym]) pos.lastPrice = prices[sym];
  const equity = equityOf(p, prices);
  p.peak = Math.max(p.peak, equity);
  const drawdown = equity / p.peak - 1;
  const halted = drawdown <= -RISK.maxDrawdownPct;
  const notes = [];
  if (halted) notes.push(`Drawdown ${(drawdown * 100).toFixed(1)}% breached the ${RISK.maxDrawdownPct * 100}% limit: new buying halted, positions can only be reduced.`);

  // 1. raw weights from forecasts
  const w = {};
  for (const t of targets) {
    const edge = t.probability - 0.5;
    let wt = 0;
    if (edge >= RISK.minEdge) {
      wt = RISK.kellyFraction * (2 * t.probability - 1); // Kelly for an even-odds binary outcome
      wt *= Math.min(1, 0.25 / Math.max(0.1, t.volAnn || 0.25)); // vol scaling toward 25% annual vol
      wt = Math.min(wt, RISK.maxPositionPct);
    }
    w[t.symbol] = wt;
  }
  // 2. sector cap
  const bySector = {};
  for (const t of targets) (bySector[t.sector] ??= []).push(t.symbol);
  for (const [sec, syms] of Object.entries(bySector)) {
    const tot = syms.reduce((s, x) => s + w[x], 0);
    if (tot > RISK.maxSectorPct) {
      syms.forEach((x) => (w[x] *= RISK.maxSectorPct / tot));
      notes.push(`${sec} sector scaled from ${(tot * 100).toFixed(1)}% to the ${RISK.maxSectorPct * 100}% sector cap.`);
    }
  }
  // 3. minimum cash
  const gross = Object.values(w).reduce((a, b) => a + b, 0);
  if (gross > 1 - RISK.minCashPct) {
    const k = (1 - RISK.minCashPct) / gross;
    Object.keys(w).forEach((x) => (w[x] *= k));
    notes.push(`All positions scaled by ${k.toFixed(2)} to keep ${RISK.minCashPct * 100}% cash.`);
  }

  // 4. execute paper trades toward targets (only names with a fresh forecast)
  const trades = [];
  for (const t of targets) {
    const price = prices[t.symbol];
    if (!price) continue;
    const cur = p.positions[t.symbol]?.shares || 0;
    let targetShares = Math.floor((w[t.symbol] * equity) / price);
    if (halted && targetShares > cur) targetShares = cur;
    const delta = targetShares - cur;
    if (!delta || Math.abs(delta * price) < equity * 0.002) continue; // skip dust trades
    p.cash -= delta * price;
    if (targetShares === 0) delete p.positions[t.symbol];
    else p.positions[t.symbol] = { shares: targetShares, sector: t.sector, lastPrice: price, beta: t.beta, volAnn: t.volAnn, probability: t.probability };
    const trade = {
      at: new Date().toISOString(), symbol: t.symbol, side: delta > 0 ? "BUY" : "SELL", shares: Math.abs(delta), price,
      reason: `Forecast P(beat NIFTY)=${(t.probability * 100).toFixed(0)}% (${t.stance}); target weight ${(w[t.symbol] * 100).toFixed(1)}%`,
      runId: t.runId, paper: true,
    };
    trades.push(trade);
    p.trades.push(trade);
  }
  for (const t of targets) if (p.positions[t.symbol]) Object.assign(p.positions[t.symbol], { probability: t.probability, beta: t.beta, volAnn: t.volAnn });
  const eq = equityOf(p, prices);
  p.equityHistory.push({ at: new Date().toISOString(), equity: eq });
  p.trades = p.trades.slice(-300);
  setPortfolio(p);
  return { trades, notes, halted };
}

export function snapshot(prices = {}) {
  const p = portfolio();
  const equity = equityOf(p, prices);
  const positions = Object.entries(p.positions).map(([symbol, pos]) => {
    const price = prices[symbol] ?? pos.lastPrice;
    return { symbol, ...pos, price, value: pos.shares * price, weight: (pos.shares * price) / equity };
  });
  const sectors = {};
  for (const x of positions) sectors[x.sector] = (sectors[x.sector] || 0) + x.weight;
  return {
    equity, cash: p.cash, cashPct: p.cash / equity, peak: p.peak, drawdown: equity / p.peak - 1,
    positions, sectors, trades: p.trades.slice(-25).reverse(), equityHistory: p.equityHistory.slice(-100),
    limits: RISK, checks: limitChecks(positions, sectors, p.cash / equity, equity / p.peak - 1),
    stress: stressTests(positions, equity), var95: var95(positions),
  };
}

function limitChecks(positions, sectors, cashPct, dd) {
  const eps = 0.005; // tolerance for price drift since last rebalance
  return [
    { rule: `Max position ${RISK.maxPositionPct * 100}%`, ok: positions.every((x) => x.weight <= RISK.maxPositionPct + eps), value: `${(Math.max(0, ...positions.map((x) => x.weight)) * 100).toFixed(1)}% largest` },
    { rule: `Max sector ${RISK.maxSectorPct * 100}%`, ok: Object.values(sectors).every((v) => v <= RISK.maxSectorPct + eps), value: `${(Math.max(0, ...Object.values(sectors)) * 100).toFixed(1)}% largest` },
    { rule: `Min cash ${RISK.minCashPct * 100}%`, ok: cashPct >= RISK.minCashPct - eps, value: `${(cashPct * 100).toFixed(1)}% cash` },
    { rule: `Drawdown halt at -${RISK.maxDrawdownPct * 100}%`, ok: dd > -RISK.maxDrawdownPct, value: `${(dd * 100).toFixed(1)}% from peak` },
  ];
}

// Scenario P&L as % of equity.
function stressTests(positions, equity) {
  const impact = (fn) => positions.reduce((s, x) => s + x.value * fn(x), 0) / (equity || 1);
  const bySector = {};
  positions.forEach((x) => (bySector[x.sector] = (bySector[x.sector] || 0) + x.value));
  const topSector = Object.entries(bySector).sort((a, b) => b[1] - a[1])[0]?.[0];
  const biggest = [...positions].sort((a, b) => b.value - a.value)[0];
  const scen = [
    { name: "RBI surprise +100bp rate hike", desc: "Sector-specific rate sensitivities", pnl: impact((x) => (RATE_SENSITIVITY[x.sector] ?? RATE_SENSITIVITY.Market) / 100) },
    { name: "Market crash: NIFTY -10%", desc: "Each holding moves beta × -10%", pnl: impact((x) => -0.10 * (x.beta ?? 1)) },
    { name: "Severe crash: NIFTY -20%", desc: "Each holding moves beta × -20%", pnl: impact((x) => -0.20 * (x.beta ?? 1)) },
    { name: `Sector shock: ${topSector ?? "largest sector"} -15%`, desc: "Largest sector exposure falls 15%", pnl: impact((x) => (x.sector === topSector ? -0.15 : 0)) },
    { name: `Single-name gap: ${biggest?.symbol ?? "largest holding"} -30%`, desc: "Fraud-style gap down on the largest holding", pnl: impact((x) => (x === biggest ? -0.30 : 0)) },
  ];
  return scen.map((s) => ({ ...s, pnlPct: s.pnl, withinLimit: s.pnl > -RISK.maxDrawdownPct }));
}

// Parametric 1-day 95% VaR assuming 0.5 average pairwise correlation.
function var95(positions) {
  const s = positions.map((x) => x.weight * ((x.volAnn ?? 0.25) / Math.sqrt(252)));
  let v = 0;
  for (let i = 0; i < s.length; i++) for (let j = 0; j < s.length; j++) v += s[i] * s[j] * (i === j ? 1 : 0.5);
  return 1.645 * Math.sqrt(v);
}
