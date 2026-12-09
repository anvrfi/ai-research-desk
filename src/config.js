// Central configuration: universe, benchmark, risk limits, model settings.

export const BENCHMARK = { symbol: "^NSEI", name: "NIFTY 50" };

// Research universe: liquid NSE large caps across sectors (Yahoo symbols end in .NS).
export const UNIVERSE = [
  { symbol: "RELIANCE.NS", name: "Reliance Industries", sector: "Energy" },
  { symbol: "TCS.NS", name: "Tata Consultancy Services", sector: "IT" },
  { symbol: "INFY.NS", name: "Infosys", sector: "IT" },
  { symbol: "HDFCBANK.NS", name: "HDFC Bank", sector: "Financials" },
  { symbol: "ICICIBANK.NS", name: "ICICI Bank", sector: "Financials" },
  { symbol: "SBIN.NS", name: "State Bank of India", sector: "Financials" },
  { symbol: "BHARTIARTL.NS", name: "Bharti Airtel", sector: "Telecom" },
  { symbol: "ITC.NS", name: "ITC", sector: "FMCG" },
  { symbol: "HINDUNILVR.NS", name: "Hindustan Unilever", sector: "FMCG" },
  { symbol: "LT.NS", name: "Larsen & Toubro", sector: "Industrials" },
  { symbol: "MARUTI.NS", name: "Maruti Suzuki", sector: "Auto" },
  { symbol: "SUNPHARMA.NS", name: "Sun Pharmaceutical", sector: "Pharma" },
];

export const FORECAST = {
  horizonWeeks: 4,
  // The forecast question every judge agent answers.
  question: (name) => `Will ${name} beat the NIFTY 50 (total price return) over the next 4 weeks?`,
};

// Paper-portfolio risk limits. Paper trading only: no broker connection exists in this codebase.
export const RISK = {
  startingCapital: 1_000_000, // INR, notional
  maxPositionPct: 0.10, // no single stock above 10% of equity
  maxSectorPct: 0.30, // no sector above 30% of equity
  minCashPct: 0.10, // always hold at least 10% cash
  maxDrawdownPct: 0.15, // halt new buys if paper equity falls 15% from peak
  minEdge: 0.04, // only take a position if P(beat) differs from 50% by >= 4 pts
  kellyFraction: 0.25, // quarter-Kelly sizing on the forecast edge
};

// Sector sensitivity to a +100bp surprise rate hike (approximate % price move),
// used only for stress tests. Rate-sensitive sectors (banks, autos, real estate) move most.
export const RATE_SENSITIVITY = {
  Financials: -4.0, Auto: -3.5, Industrials: -3.0, Energy: -2.0, Telecom: -2.0,
  FMCG: -1.0, Pharma: -0.5, IT: -0.5, Market: -2.5,
};

// List prices in USD per 1M tokens, for cost reporting. `long` applies when one request's
// prompt is over `longAbove` input tokens (Haiku 5.5 is tiered; the others are flat).
export const PRICES = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5, longAbove: 100_000, long: { input: 0.5, output: 2.5 } },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-opus-5-5": { input: 4, output: 20 },
};

export const LLM = {
  model: process.env.DESK_MODEL || "claude-haiku-5-5",
  // Refusal fallbacks (server-side). Set DESK_FALLBACKS=off to disable.
  fallbacks: (process.env.DESK_FALLBACKS || "on") !== "off",
};

// Cost of one request. Priced by the model that answered (a server-side fallback can differ
// from LLM.model); a model missing from PRICES is priced at Opus rates as an upper estimate.
export function costUSD(model, inputTokens, outputTokens) {
  const p = PRICES[model] ?? PRICES["claude-opus-5-5"];
  const r = p.longAbove && inputTokens > p.longAbove ? p.long : p;
  return (inputTokens * r.input + outputTokens * r.output) / 1e6;
}
if (!PRICES[LLM.model]) console.warn(`No price listed for ${LLM.model}: cost is estimated at Opus 5.5 rates.`);

export const DISCLAIMER =
  "Educational research only, not investment advice. AI forecasts are probabilities, not promises, and can be wrong. " +
  "All trades shown are simulated paper trades with no real money. Past performance does not guarantee future returns. " +
  "Consult a SEBI-registered investment adviser before making investment decisions.";
