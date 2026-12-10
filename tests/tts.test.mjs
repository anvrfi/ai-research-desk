// Voice tests (offline): Gnani is replaced by a mocked fetch, so no credit is spent.
// node tests/tts.test.mjs
import fs from "node:fs";
process.env.DESK_TTS_CACHE = "data/test-tts";
process.env.DESK_STATE ??= "data/test-tts-state.json";
process.env.DESK_OFFLINE = "1";
process.env.GNANI_API_KEY = "test-key";
process.env.GNANI_MIN_GAP_MS = "0";
process.env.GNANI_RETRY_MS = "1";
process.env.GNANI_DAILY_CHAR_LIMIT = "5000";
fs.rmSync("data/test-tts", { recursive: true, force: true });

const { chunkText, cleanForSpeech, synthesize, ttsUsage, TtsError } = await import("../src/tts.js");
const { speechFor, checkNumbers } = await import("../src/speech.js");
const { DISCLAIMER, DISCLAIMER_HI, TTS } = await import("../src/config.js");

let failures = 0;
const check = (name, cond, extra = "") => { console.log(`${cond ? "PASS" : "FAIL"}  ${name} ${extra}`); if (!cond) failures++; };
const rejects = async (p) => { try { await p; return null; } catch (e) { return e; } };

// ---- mock Gnani ----
const calls = [];
let script = []; // queue of responses; default is a small mp3
globalThis.fetch = async (url, init) => {
  calls.push({ url, headers: init.headers, body: JSON.parse(Buffer.from(init.body).toString("utf8")), raw: init.body });
  const next = script.shift();
  if (next) return next();
  return new Response(Buffer.from(`MP3:${calls.length}`), { status: 200, headers: { "content-type": "audio/mpeg" } });
};
const jsonRes = (status, body) => () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

// 1. Text preparation
check("citation tags are stripped", cleanForSpeech("Profit rose 12% [F3, F7]. Margins fell [F2].") === "Profit rose 12%. Margins fell.");
const long = Array.from({ length: 120 }, (_, i) => `यह वाक्य संख्या ${i} है।`).join(" ");
const chunks = chunkText(long, 500);
check("chunks stay under the limit", chunks.every((c) => c.length <= 500), `(${chunks.length} chunks)`);
check("chunks keep all the text", chunks.join(" ") === long);
check("chunks split at the Hindi full stop", chunks.every((c) => c.endsWith("।")));
check("a single huge sentence is still split", chunkText("x ".repeat(3000), TTS.maxChunkChars).every((c) => c.length <= TTS.maxChunkChars));

// 2. What is spoken
const run = {
  id: "R1-TEST", forecast: { probability: 0.58 },
  explanation: { headline: "Test Bank: 58% chance of beating the market", plain_english: "Profit rose 12% [F1].", what_it_means_for_you: "Spread your risk.", hindi_summary: "संभावना 58% है [F1]।" },
};
const en = await speechFor(run, "en-IN");
check("English read-out ends with the disclaimer", en.text.endsWith(DISCLAIMER) && !en.text.includes("[F1]"));
const hi = await speechFor(run, "hi-IN");
check("Hindi read-out ends with the Hindi disclaimer", hi.text.endsWith(DISCLAIMER_HI) && !hi.text.includes("[F1]"));
const ta = await rejects(speechFor(run, "ta-IN"));
check("regional languages need the AI agents in offline mode", ta?.status === 503, `(${ta?.message})`);
check("unknown or inherited language names are refused", (await rejects(speechFor(run, "toString")))?.status === 400);

// 3. Translation number check
check("faithful translation passes", checkNumbers("58% chance, 4 weeks, NIFTY 50", "58% வாய்ப்பு, 4 வாரங்கள், NIFTY 50", 0.58) === null);
check("native digits are understood", checkNumbers("58% chance", "संभावना ५८% है", 0.58) === null);
check("a changed number is rejected", /not in the English/.test(checkNumbers("58% chance", "68% வாய்ப்பு", 0.58) || ""));
check("a dropped probability is rejected", /missing/.test(checkNumbers("58% chance over 4 weeks", "4 வாரங்கள்", 0.58) || ""));

// 4. Calling Gnani
const a = await synthesize(hi.text, "hi-IN");
const c0 = calls[0];
check("request goes to the Gnani endpoint", c0.url === TTS.url);
check("API key is sent in X-API-Key-ID", c0.headers["X-API-Key-ID"] === "test-key");
check("request uses Sunaina, timbre-v3.0, mp3", c0.body.voice === "Sunaina" && c0.body.model === "timbre-v3.0" && c0.body.audio_config.container === "mp3" && c0.body.language === "hi-IN");
check("Hindi text is sent as UTF-8", Buffer.from(c0.raw).toString("utf8").includes("संभावना") && c0.body.text === cleanForSpeech(hi.text));
check("audio comes back, not cached the first time", a.audio.length > 0 && a.cached === false);
const before = calls.length;
const b = await synthesize(hi.text, "hi-IN");
check("second request is served from cache (no API call)", b.cached === true && calls.length === before);

const parts = await synthesize("Sentence one. ".repeat(200), "en-IN");
const used = calls.length - before;
check("long text is sent in several requests and joined", used >= 2 && parts.audio.toString().startsWith("MP3:"), `(${used} requests)`);

const [p1, p2] = await Promise.all([synthesize("Same text twice.", "en-IN"), synthesize("Same text twice.", "en-IN")]);
check("identical parallel requests share one call", p1.audio.equals(p2.audio) && calls.filter((c) => c.body.text === "Same text twice.").length === 1);

// 5. Errors and limits
script = [jsonRes(429, { detail: { error_code: "RATE_LIMITED" } })];
const retried = await synthesize("Retry after rate limit.", "en-IN");
check("a 429 is retried and then succeeds", retried.audio.length > 0);

script = [jsonRes(500, { success: false, message: "No audio generated during synthesis" }), jsonRes(500, { success: false, message: "No audio generated during synthesis" }), jsonRes(500, { success: false, message: "No audio generated during synthesis" })];
const e500 = await rejects(synthesize("This will fail.", "en-IN"));
check("repeated 500s give a clear error", e500 instanceof TtsError && /No audio generated/.test(e500.message), `(${e500?.message})`);

script = [jsonRes(401, { detail: { error_code: "INVALID_API_KEY" } })];
const e401 = await rejects(synthesize("Bad key.", "en-IN"));
check("a rejected key is reported without leaking it", e401?.status === 503 && !e401.message.includes("test-key"), `(${e401?.message})`);

const n = calls.length;
const eCap = await rejects(synthesize("x".repeat(6000), "en-IN"));
check("the daily character cap blocks the request before any call", eCap?.status === 429 && calls.length === n, `(${eCap?.message})`);
check("usage counts characters and rupees", ttsUsage.chars > 0 && ttsUsage.inr >= 0, `(${ttsUsage.chars} chars ≈ ₹${ttsUsage.inr})`);

fs.rmSync("data/test-tts", { recursive: true, force: true });
console.log(failures ? `\n${failures} check(s) FAILED` : "\nAll voice checks passed");
process.exit(failures ? 1 : 0);
