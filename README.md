# AI Research Desk: signal in the noise

An autonomous multi-agent research desk for Indian equities that is **right, sourced and hard to fool**.
It reads live NSE market data, fundamentals and news, has three agents debate each company, makes a judge agent commit
to a calibrated probability, checks every claim against a source passage, keeps out rumours, hype and prompt injections,
runs a risk-managed **paper** portfolio, and explains the result to a first-time investor in plain English and Hindi, and reads it aloud in 10 Indian languages.

> ⚠ **Educational research only, not investment advice.** Forecasts are probabilities, not promises. All trades are simulated
> paper trades: there is no brokerage connection anywhere in this codebase. Consult a SEBI-registered investment adviser before investing.

Built for **promptwaves** (jsmyn.labs), Problem Statement 2: *Signal in the noise*.

**Live demo:** https://ai-research-desk-k4yx.onrender.com

> ⏳ **Please wait for the app to start.** The demo runs on Render's free plan, which puts the app to sleep after about 15 minutes without visitors.
> The first visit after that is a **cold start**: Render shows a loading screen while the server wakes up, which usually takes **about a minute**.
> Keep the tab open and let it finish loading before using the desk. Once it's up, pages and analyses respond at normal speed.
> A cold start also clears earlier runs and the paper portfolio, because the free plan's disk is reset.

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
| 07 | **Explains simply** | Explainer agent: a plain-English summary, "what this means for you", a **Hindi summary** and a glossary. **Voice** read-out in **10 Indian languages** (English, Hindi, Tamil, Telugu, Kannada, Malayalam, Marathi, Bengali, Gujarati, Punjabi) through **Gnani Vachana** text-to-speech (`src/tts.js`), with the browser's own speech synthesis as a fallback. Regional languages are translated on demand from the English explanation, and a translation is rejected if it changes or invents a number (`src/speech.js`). |
| 08 | **Stays within guardrails** | Risk disclosure on every screen and every run, spoken at the end of every voice read-out in the listener's language, no buy/sell instructions in the explainer, probabilities instead of promises, paper trades only. |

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

## Listening to the explanation (voice)

Every analysis can be read aloud from the **Explain** tab.

1. Run an analysis (or open one from the history list), then open the **Explain** tab.
2. Under *What this means for you*, choose a language in the **Listen in** menu.
3. Press **🔊 Listen**. The line under the buttons shows progress: *Translating…* (regional languages only), *Generating the voice…*, then *Playing*.
4. Press **Stop** to stop. Playing the same run in the same language again starts at once and costs nothing, because the audio is cached.

### Languages

| Language | Code | Where the text comes from | Shown on screen |
|---|---|---|---|
| English | `en-IN` | The explainer agent's English explanation | The explanation at the top of the tab |
| हिंदी · Hindi | `hi-IN` | The explainer agent's Hindi summary | The *हिंदी में सारांश* card |
| தமிழ் · Tamil | `ta-IN` | Translated on demand from the English explanation | A *Summary in …* card appears |
| తెలుగు · Telugu | `te-IN` | Translated on demand | *Summary in …* card |
| ಕನ್ನಡ · Kannada | `kn-IN` | Translated on demand | *Summary in …* card |
| മലയാളം · Malayalam | `ml-IN` | Translated on demand | *Summary in …* card |
| मराठी · Marathi | `mr-IN` | Translated on demand | *Summary in …* card |
| বাংলা · Bengali | `bn-IN` | Translated on demand | *Summary in …* card |
| ગુજરાતી · Gujarati | `gu-IN` | Translated on demand | *Summary in …* card |
| ਪੰਜਾਬੀ · Punjabi | `pa-IN` | Translated on demand | *Summary in …* card |

All 10 are spoken by the same **Gnani Vachana** voice, **Sunaina** (model `timbre-v3.0`), so the desk sounds like the same person in every language.

### What you hear

* **English:** the headline, the plain-English explanation, *what this means for you*, then the full risk disclaimer.
* **Hindi:** the Hindi summary, then the disclaimer in Hindi.
* **Other languages:** the translated explanation, then the translated disclaimer. The translation is shown on screen so you can read along.
* Fact references such as `[F3]` are removed before speaking. Every read-out ends with the disclaimer, in the listener's language.

### How translations are kept honest

* Translation happens the first time a language is chosen for a run. It takes one low-cost Claude call, a few seconds, and is then saved with the run.
* A translation is **rejected** if it contains a number that isn't in the English text, or if it leaves out the forecast probability. A translation can never change what the desk forecast. If it fails twice, the desk shows an error instead of speaking it.
* Translations are told to keep company names, *NIFTY 50* and *SEBI* unchanged, and never to add buy or sell advice.

### When the server voice isn't available

* **No `GNANI_API_KEY`, or a Gnani error:** the desk uses your browser's built-in voice instead, and the status line says why. Browsers usually have English and often Hindi voices. Other languages play only if your device has a voice installed for them; otherwise the status line says so.
* **Offline mode (no `ANTHROPIC_API_KEY`):** only English and Hindi are offered. The other languages are greyed out as *(needs AI agents)*, because they need Claude to translate.
* **Gnani busy or daily cap reached:** if Gnani is still rate-limiting after retries, or the daily character cap is reached, the status line explains and the browser voice is used.
* **Too many listens from one visitor:** after 40 voice requests in 10 minutes, the status line asks you to wait a few minutes before trying again.
* **"Press Listen again to play it":** some browsers block audio that starts more than a few seconds after a click. The audio is ready by then, so pressing Listen again plays it at once.

### Cost

Gnani charges ₹18 per 10,000 characters. A Hindi read-out is about 650 characters (≈₹1.20), an English one about 1,400 (≈₹2.50), and a translated one about 1,600 (≈₹2.90). Replays are free because the audio is cached. Characters spoken and their ₹ cost appear in the badge at the top of the page, next to the LLM cost.

### Settings

| Variable | Default | Purpose |
|---|---|---|
| `GNANI_API_KEY` | *(none)* | Turns on the Gnani voice. Without it the browser's voice is used. |
| `GNANI_TTS_VOICE` | `Sunaina` | Voice name (case-sensitive; see Gnani's voice list). |
| `GNANI_TTS_MODEL` | `timbre-v3.0` | Gnani model. Voices differ between models. |
| `GNANI_DAILY_CHAR_LIMIT` | `200000` | Most characters the server will send to Gnani per day (≈₹360). |
| `TRUST_PROXY` | *(unset)* | Set to `1` behind Render or nginx, so per-visitor limits see the real visitor IP. |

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
* **Voice (Gnani Vachana):** the API key stays on the server. `POST /api/tts` only speaks text from runs the desk produced, never free text, so the credit can't be spent on arbitrary input. Requests go one at a time (the key allows about one per second), long text is split under Gnani's 2,048-character limit, and mp3 audio is cached in `data/tts/` so replays are free. A daily character cap (`GNANI_DAILY_CHAR_LIMIT`, default 200,000 ≈ ₹360) and a per-visitor limit protect the credit. Characters spoken and their ₹ cost are shown next to the LLM cost.
* **Resilience:** if an LLM step fails live (network, refusal or bad output), that step falls back to a deterministic rule-based agent, and the run is clearly marked as degraded. Without an API key, the whole desk runs in **offline rule-based mode**, so it never shows a blank screen.

## Data sources

| Source | Used for | Notes |
|---|---|---|
| **Yahoo Finance** via [`yahoo-finance2`](https://github.com/gadicc/node-yahoo-finance2) (unofficial, open source) | NSE prices (`.NS` symbols), NIFTY 50 (`^NSEI`) history, fundamentals/valuation, news headlines | Free, no API key. Data may be delayed. Cited as "Yahoo Finance market data" / "Yahoo Finance (company financials)". |
| **Google News RSS** (best effort) | Extra Indian news headlines when Yahoo returns few | Public RSS feed, used only if available. |
| **Gnani Vachana** text-to-speech ([docs.gnani.ai](https://docs.gnani.ai)) | Voice read-outs, model `timbre-v3.0`, voice **Sunaina** | Needs `GNANI_API_KEY`. ₹18 per 10,000 characters (list price, excl. GST). Without a key the browser's voice is used. |
| **User / judge feed items** | Live shocks, filings, rumours | Verified by the guard before use. |
| `fixtures/shocks/*.json` | Demo Market Shock scenarios | **Synthetic test items written for this project**, not real announcements. |

Follow each provider's terms of use. This project uses the data for non-commercial, educational research.

## Models and AI usage (declared as the rules require)

* **Agents' LLM:** Anthropic Claude through the official `@anthropic-ai/sdk`, with structured outputs (`output_config.format`) and per-agent `effort`. The model is set with `DESK_MODEL`:
  * **Default and deployed (Render):** **Claude Haiku 5.5** (`claude-haiku-5-5`), used when `DESK_MODEL` is unset and set explicitly in `render.yaml`. It is fast and low-cost, at about $0.01 per analysis.
  * **Optional:** **Claude Opus 5.5** (`claude-opus-5-5`) with `DESK_MODEL=claude-opus-5-5`. It gives deeper debate and judging, at about $0.27 per analysis.
  * Run cost in the UI is priced per request from the list prices in `src/config.js` (`PRICES`), using the model that actually answered. Haiku's higher rate for prompts over 100K tokens is included.
  * Server-side refusal fallbacks (`fallbacks: "default"`) are on by default and can be turned off with `DESK_FALLBACKS=off`. Haiku 5.5 has no server-side fallback, so on Haiku a declined request stays declined. The desk then falls back to its rule-based agent for that step.
* **Translation for voice:** regional-language read-outs are translated by the same Claude model (`effort: low`), cached on the run. Every number in the translation must appear in the English source, and the forecast probability must be kept.
* **Text-to-speech:** Gnani Vachana `timbre-v3.0` with the **Sunaina** voice (set with `GNANI_TTS_VOICE` / `GNANI_TTS_MODEL`).
* **AI coding assistant disclosure:** this project was built with the help of **Claude Code** (Anthropic's AI coding assistant), which wrote code under the team's direction during the hackathon.

## Run locally

```bash
npm install
cp .env.example .env        # add ANTHROPIC_API_KEY and GNANI_API_KEY (both optional: offline agents / browser voice)
npm start                   # http://localhost:3000
npm test                    # Market Shock suite + voice tests (Gnani is mocked: no credit used)
```

## Deploy (Render)

`render.yaml` is included. Create a new **Blueprint** (or Web Service) from the repo, set `ANTHROPIC_API_KEY` and `GNANI_API_KEY`, and deploy.
Build command: `npm ci`; start command: `npm start`; health check: `/api/config`.
The Blueprint sets `NODE_VERSION=22` and `DESK_MODEL=claude-haiku-5-5`. To deploy on Opus instead, change `DESK_MODEL` in `render.yaml` or in the Render dashboard. Note that a Blueprint sync puts the value from `render.yaml` back.
Note: state is kept in memory with a best-effort `data/state.json`, so the free tier's disk resets on redeploy.
Cold starts: on the free plan the service sleeps after about 15 minutes without traffic, and the next request waits about a minute while it starts again (see the note under **Live demo** above). A paid instance type stays awake.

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
| `POST` | `/api/speech` `{runId, lang}` | Text the desk speaks for a run (translates on demand for regional languages) |
| `POST` | `/api/tts` `{runId, lang}` | mp3 read-out of a run through Gnani (`lang` e.g. `hi-IN`, `ta-IN`) |

## Limitations (honest notes)

* Exchange filings are not scraped automatically. NSE's website does not offer an open API, so filings enter through the feed and are trusted only if the link is on an official domain (`nseindia.com`, `bseindia.com`, `sebi.gov.in`, `rbi.org.in`, …).
* News items are headline-level (the full article text is not fetched).
* Sector rate sensitivities used in stress tests are desk assumptions, labelled as such, and never cited as facts.
* Run cost in the UI is an estimate from list prices. It ignores any discounts on your account, and a model missing from `PRICES` is priced at Opus 5.5 rates. The billed amount is in Anthropic Console → Usage.
* Voice: the daily character count is kept in memory, so it resets when the server restarts. Sunaina is not on Gnani's recommended list for Bengali (it still speaks it); set `GNANI_TTS_VOICE` to change the voice. Regional-language read-outs need the LLM for translation, so they are unavailable in offline mode.
* Probabilities are judgement-based and not yet back-tested. Each forecast stores its resolution date and starting price so it can be scored later.
