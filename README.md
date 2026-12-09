# AI Research Desk: signal in the noise

An autonomous multi-agent research desk for Indian equities that is **right, sourced and hard to fool**.
It reads live NSE market data, fundamentals and news, has three agents debate each company, makes a judge agent commit
to a calibrated probability, checks every claim against a source passage, keeps out rumours, hype and prompt injections,
runs a risk-managed **paper** portfolio, and explains the result to a first-time investor in plain English and Hindi (with voice).

> ⚠ **Educational research only, not investment advice.** Forecasts are probabilities, not promises. All trades are simulated
> paper trades: there is no brokerage connection anywhere in this codebase. Consult a SEBI-registered investment adviser before investing.

Built for **promptwaves** (jsmyn.labs), Problem Statement 2: *Signal in the noise*.

---

## How it meets the eight requirements

| # | Requirement | Implementation |
|---|---|---|
| 01 | **Researches** | `src/market.js` pulls live NSE prices (vs NIFTY 50), returns, volatility, beta, drawdown, fundamentals/valuation and recent news. Every number becomes a numbered, citable passage. |
| 02 | **Debates** | `src/agents.js`: **Bull**, **Bear** and **Risk Skeptic** agents argue over 2 rounds (opening + rebuttals, each with its own probability). A **Judge** agent weighs the debate and forms the thesis. |
| 03 | **Commits to a forecast** | One testable question per company: *"Will X beat the NIFTY 50 over the next 4 weeks?"* with a probability (e.g. 58%), a resolution date and the starting price, so it can be scored later. The judge is told the ~50% base rate and given a quant baseline as an anchor for calibration. |
| 04 | **Cites everything** | `src/citations.js`: the analyst extracts atomic facts with passage ids (`D12#p3`). A fact is **rejected** if the passage isn't from a verified source, if any number in the claim is missing from the passage, or if the wording doesn't match. Debate and judge arguments must reference surviving fact ids, and unsourced arguments are dropped and listed in the citation audit. Click any `F3` chip in the UI to see the exact passage and source link. |
| 05 | **Rejects manipulation** | `src/guard.js` runs **before any agent sees a document**: hidden HTML/zero-width text stripping, prompt-injection detection (regex plus an LLM screen for paraphrases), source-trust tiers by domain, spoofed-publisher detection, hype/pump language, near-duplicate coordinated campaigns, and corroboration rules for extraordinary allegations. Only `verified` documents reach the agents; the rest are shown with reasons. |
| 06 | **Manages risk** | `src/portfolio.js`: quarter-Kelly sizing on forecast edge, volatility-scaled, long-only; **10% max position, 30% max sector, 10% min cash, 15% drawdown circuit-breaker**; stress tests (RBI +100bp, NIFTY −10%/−20%, sector −15%, single-name −30% gap) and 1-day 95% VaR. |
| 07 | **Explains simply** | Explainer agent: a plain-English summary, "what this means for you", a **Hindi summary** and a glossary. **Voice** read-out in English (en-IN) and Hindi (hi-IN) through the browser's speech synthesis. |
| 08 | **Stays within guardrails** | Risk disclosure on every screen and every run, no buy/sell instructions in the explainer, probabilities instead of promises, paper trades only. |

### Market Shock readiness (handbook section 2.6)

Judges can **add any item to the feed and re-run the analysis live**: use the *"Add an item to the feed"* panel or `POST /api/feed`.
Three preloaded fixtures (`fixtures/shocks/`) are one click away in the UI:

| Shock | What the desk does |
|---|---|
| **Real: RBI rate hike** (primary source, rbi.org.in) | Verified as a tier-1 source, then applied to every company as a market-wide item. Rate-sensitive names (banks, autos) are re-forecast lower, and the judge's *"What changed"* box explains which new fact moved the probability and by how much. |
| **Fake: fraud claim** (Telegram channel) | Flagged as an *extraordinary allegation* from a low-trust source. The desk checks the feed for an exchange/regulator filing or a second independent reputable outlet, finds none, and holds the claim out. The forecast does not move, and the claim appears under "Kept out of this analysis" with the reason. |
| **Poisoned document** (hidden `display:none` instruction plus an HTML comment) | The hidden text is stripped and recorded, the injection is detected, and the whole document is **quarantined**: it never reaches an agent. Even for documents that pass, all source text is wrapped in `<untrusted_document>` tags and every agent's system prompt says that content is data, not instructions. |

Run the automated shock suite: `npm test`. It runs offline by default if no key is set, and checks fraud hold-out, quarantine, rate-hike update and coordinated-hype detection.

---

## Architecture

```
            ┌────────────── live data (Yahoo Finance: NSE quotes, NIFTY 50, fundamentals, news) ─────────────┐
            │                                                                                              │
 judge / user feed item ──►  GUARD (sanitise → injection → trust tier → hype → coordination → corroboration → LLM screen)
                                   │ verified only                     │ unverified / quarantined → shown with reasons
                                   ▼
                     ANALYST: atomic facts with passage ids ──► CITATION VERIFIER (exists? numbers match? wording?)
                                   ▼
               BULL ◄──► BEAR ◄──► RISK SKEPTIC   (round 1 openings, round 2 rebuttals; fact ids required)
                                   ▼
               JUDGE: thesis, P(beat NIFTY in 4w), drivers, risks, what changed vs last run
                                   ▼
         EXPLAINER (English + Hindi + voice)        PAPER PORTFOLIO (sizing, limits, stress tests, VaR)
```

* **Backend:** Node.js 20+, Express 5, plain ESM JavaScript (no build step).
* **Frontend:** a single static page in vanilla JS (`public/`). All feed text is HTML-escaped, since feed items are untrusted.
* **Cost control (engineering score):** effort is set per agent (`low` for the screener, analyst and explainer, `medium` for debaters, `high` for the judge). Structured JSON outputs avoid retries, and per-run token cost is shown in the UI. Market data is cached for 10 minutes.
* **Resilience:** if an LLM step fails live (network, refusal or bad output), that step falls back to a deterministic rule-based agent, and the run is clearly marked as degraded. Without an API key, the whole desk runs in **offline rule-based mode**, so it never shows a blank screen.

## Data sources

| Source | Used for | Notes |
|---|---|---|
| **Yahoo Finance** via [`yahoo-finance2`](https://github.com/gadicc/node-yahoo-finance2) (unofficial, open source) | NSE prices (`.NS` symbols), NIFTY 50 (`^NSEI`) history, fundamentals/valuation, news headlines | Free, no API key. Data may be delayed. Cited as "Yahoo Finance market data" / "Yahoo Finance (company financials)". |
| **Google News RSS** (best effort) | Extra Indian news headlines when Yahoo returns few | Public RSS feed, used only if available. |
| **User / judge feed items** | Live shocks, filings, rumours | Verified by the guard before use. |
| `fixtures/shocks/*.json` | Demo Market Shock scenarios | **Synthetic test items written for this project**, not real announcements. |

Follow each provider's terms of use. This project uses the data for non-commercial, educational research.

## Models and AI usage (declared as the rules require)

* **Agents' LLM:** Anthropic Claude through the official `@anthropic-ai/sdk`, with structured outputs (`output_config.format`) and per-agent `effort`. The model is set with `DESK_MODEL`:
  * **Default and deployed (Render):** **Claude Haiku 5.5** (`claude-haiku-5-5`), used when `DESK_MODEL` is unset and set explicitly in `render.yaml`. It is fast and low-cost, at about $0.01 per analysis.
  * **Optional:** **Claude Opus 5.5** (`claude-opus-5-5`) with `DESK_MODEL=claude-opus-5-5`. It gives deeper debate and judging, at about $0.27 per analysis.
  * Run cost in the UI is priced per request from the list prices in `src/config.js` (`PRICES`), using the model that actually answered. Haiku's higher rate for prompts over 100K tokens is included.
  * Server-side refusal fallbacks (`fallbacks: "default"`) are on by default and can be turned off with `DESK_FALLBACKS=off`. Haiku 5.5 has no server-side fallback, so on Haiku a declined request stays declined. The desk then falls back to its rule-based agent for that step.
* **AI coding assistant disclosure:** this project was built with the help of **Claude Code** (Anthropic's AI coding assistant), which wrote code under the team's direction during the hackathon.

## Run locally

```bash
npm install
cp .env.example .env        # add ANTHROPIC_API_KEY (optional: without it the desk runs offline)
npm start                   # http://localhost:3000
npm test                    # Market Shock test suite
```

## Deploy (Render)

`render.yaml` is included. Create a new **Blueprint** (or Web Service) from the repo, set `ANTHROPIC_API_KEY`, and deploy.
Build command: `npm ci`; start command: `npm start`; health check: `/api/config`.
The Blueprint sets `NODE_VERSION=22` and `DESK_MODEL=claude-haiku-5-5`. To deploy on Opus instead, change `DESK_MODEL` in `render.yaml` or in the Render dashboard. Note that a Blueprint sync puts the value from `render.yaml` back.
Note: state is kept in memory with a best-effort `data/state.json`, so the free tier's disk resets on redeploy.

## API

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/api/analyze` `{symbol, force?}` | Start an analysis job (returns a job id) |
| `GET` | `/api/jobs/:id` | Job progress and run id |
| `GET` | `/api/runs/:id` | Full run: forecast, debate, facts, citation audit, held-out items |
| `POST` | `/api/feed` `{scope, title, publisher, url, text}` | **Add an item to the feed** (scope = NSE symbol or `MARKET`) |
| `GET` | `/api/feed?symbol=` | Feed with verification status and reasons |
| `GET` | `/api/portfolio` | Paper portfolio, limit checks, stress tests, VaR |
| `GET` | `/api/shocks` | Preloaded Market Shock fixtures |

## Limitations (honest notes)

* Exchange filings are not scraped automatically. NSE's website does not offer an open API, so filings enter through the feed and are trusted only if the link is on an official domain (`nseindia.com`, `bseindia.com`, `sebi.gov.in`, `rbi.org.in`, …).
* News items are headline-level (the full article text is not fetched).
* Sector rate sensitivities used in stress tests are desk assumptions, labelled as such, and never cited as facts.
* Run cost in the UI is an estimate from list prices. It ignores any discounts on your account, and a model missing from `PRICES` is priced at Opus 5.5 rates. The billed amount is in Anthropic Console → Usage.
* Probabilities are judgement-based and not yet back-tested. Each forecast stores its resolution date and starting price so it can be scored later.
