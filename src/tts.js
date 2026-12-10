// Text-to-speech through Gnani Vachana (POST /api/v1/tts/inference, raw audio back).
// The API key stays on the server. Requests are sent one at a time (the key allows about
// one per second), long text is split under the 2,048-character limit, and audio is cached
// on disk so replaying a report costs nothing. A daily character cap protects the credit.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { TTS, LANGUAGES } from "./config.js";

const CACHE_DIR = path.resolve(process.env.DESK_TTS_CACHE || "data/tts");

export class TtsError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

export const ttsEnabled = () => !!process.env.GNANI_API_KEY && process.env.DESK_TTS !== "off";

const today = () => new Date().toISOString().slice(0, 10);
export const ttsUsage = { requests: 0, chars: 0, inr: 0, cacheHits: 0, day: today(), dayChars: 0 };

// Remove citation tags like [F3] or [F3, F7] and collapse whitespace.
export const cleanForSpeech = (text) =>
  String(text ?? "")
    .replace(/\[F\d+(?:\s*,\s*F\d+)*\]/g, "")
    .replace(/\s+/g, " ")
    .replace(/\s+([.,!?।])/g, "$1")
    .trim();

// Split text into pieces of at most `max` characters, at sentence ends (. ! ? । ॥) where possible.
export function chunkText(text, max = TTS.maxChunkChars) {
  const sentences = String(text).split(/(?<=[.!?।॥])\s+/).filter(Boolean);
  const pieces = [];
  for (const s of sentences) {
    if (s.length <= max) pieces.push(s);
    else {
      // A single very long sentence: break at spaces.
      let rest = s;
      while (rest.length > max) {
        let cut = rest.lastIndexOf(" ", max);
        if (cut < max / 2) cut = max;
        pieces.push(rest.slice(0, cut).trim());
        rest = rest.slice(cut).trim();
      }
      if (rest) pieces.push(rest);
    }
  }
  const chunks = [];
  let buf = "";
  for (const p of pieces) {
    if (buf && buf.length + 1 + p.length > max) {
      chunks.push(buf);
      buf = p;
    } else buf = buf ? `${buf} ${p}` : p;
  }
  if (buf) chunks.push(buf);
  return chunks;
}

// ---- one request at a time, spaced out ----
let queue = Promise.resolve();
let lastAt = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function serial(fn) {
  const p = queue.then(async () => {
    const wait = lastAt + TTS.minGapMs - Date.now();
    if (wait > 0) await sleep(wait);
    try {
      return await fn();
    } finally {
      lastAt = Date.now();
    }
  });
  queue = p.catch(() => {});
  return p;
}

async function requestChunk(text, lang) {
  const body = JSON.stringify({
    text,
    model: TTS.model,
    voice: TTS.voice,
    language: lang,
    audio_config: { sample_rate: TTS.sampleRate, container: "mp3", bitrate: TTS.bitrate },
  });
  for (let attempt = 1; ; attempt++) {
    const res = await serial(() =>
      fetch(TTS.url, {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=utf-8", "X-API-Key-ID": process.env.GNANI_API_KEY },
        body,
        signal: AbortSignal.timeout(TTS.timeoutMs),
      })
    ).catch((e) => {
      throw new TtsError(`voice service unreachable (${e.name === "TimeoutError" ? "timed out" : e.message})`, 504);
    });
    ttsUsage.requests += 1;
    const type = res.headers.get("content-type") || "";
    if (res.ok && type.startsWith("audio/")) return Buffer.from(await res.arrayBuffer());

    const detail = await res.text().catch(() => "");
    const retryable = res.status === 429 || res.status >= 500;
    if (retryable && attempt < 3) {
      await sleep(TTS.retryMs * attempt);
      continue;
    }
    if (res.status === 401 || res.status === 403) throw new TtsError(`voice service rejected the API key (${res.status})`, 503);
    if (res.status === 429) throw new TtsError("voice service is busy (rate limited); try again shortly", 429);
    throw new TtsError(`voice service error ${res.status}${res.ok ? ` (unexpected ${type || "content"})` : ""}: ${errorMessage(detail)}`, 502);
  }
}

function errorMessage(raw) {
  try {
    const j = JSON.parse(raw);
    return String(j.message || j.error?.message || j.detail?.message || j.detail?.error_code || "unknown").slice(0, 160);
  } catch {
    return String(raw).slice(0, 160) || "unknown";
  }
}

// ---- cache ----
const cacheKey = (text, lang) =>
  crypto.createHash("sha256").update(JSON.stringify([TTS.model, TTS.voice, lang, TTS.sampleRate, TTS.bitrate, text])).digest("hex");

function readCache(key) {
  try {
    return fs.readFileSync(path.join(CACHE_DIR, `${key}.mp3`));
  } catch {
    return null;
  }
}
function writeCache(key, buf) {
  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(path.join(CACHE_DIR, `${key}.mp3`), buf);
  } catch {
    /* best effort: hosting disk may be read-only */
  }
}

const inflight = new Map();

// Speak `text` in `lang`. Returns { audio: Buffer (mp3), cached, chars }.
export async function synthesize(text, lang) {
  if (!ttsEnabled()) throw new TtsError("server voice is not configured (GNANI_API_KEY)", 503);
  if (!Object.hasOwn(LANGUAGES, lang)) throw new TtsError(`unsupported language ${lang}`, 400);
  const clean = cleanForSpeech(text);
  if (!clean) throw new TtsError("nothing to speak", 400);
  const key = cacheKey(clean, lang);

  const hit = readCache(key);
  if (hit) {
    ttsUsage.cacheHits += 1;
    return { audio: hit, cached: true, chars: 0 };
  }
  if (inflight.has(key)) return inflight.get(key);

  const job = (async () => {
    if (ttsUsage.day !== today()) Object.assign(ttsUsage, { day: today(), dayChars: 0 });
    if (ttsUsage.dayChars + clean.length > TTS.dailyCharLimit)
      throw new TtsError(`daily voice limit reached (${TTS.dailyCharLimit.toLocaleString("en-IN")} characters); it resets tomorrow`, 429);
    ttsUsage.dayChars += clean.length; // reserve before calling, so parallel requests cannot overshoot
    const parts = [];
    try {
      for (const chunk of chunkText(clean)) parts.push(await requestChunk(chunk, lang));
    } catch (e) {
      ttsUsage.dayChars -= clean.length;
      throw e;
    }
    ttsUsage.chars += clean.length;
    ttsUsage.inr = +((ttsUsage.chars / 10_000) * TTS.inrPer10kChars).toFixed(2);
    const audio = Buffer.concat(parts); // mp3 frames can be joined end to end
    writeCache(key, audio);
    return { audio, cached: false, chars: clean.length };
  })();
  inflight.set(key, job);
  try {
    return await job;
  } finally {
    inflight.delete(key);
  }
}
