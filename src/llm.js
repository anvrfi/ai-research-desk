// Thin wrapper over the Anthropic Messages API: structured JSON outputs, refusal fallback, cost tracking.
// If no credentials are configured the desk runs in "offline" mode with deterministic rule-based agents.

import Anthropic from "@anthropic-ai/sdk";
import { LLM, costUSD } from "./config.js";

let client = null;
export function llmEnabled() {
  if (process.env.DESK_OFFLINE === "1") return false;
  if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) return false;
  client ??= new Anthropic();
  return true;
}

export const usage = { calls: 0, input: 0, output: 0, usd: 0 };

// Call Claude and return parsed JSON matching `schema`.
// `effort` trades depth for cost: low for screening/extraction, medium for debaters, high for the judge.
export async function callJSON({ system, user, schema, effort = "medium", maxTokens = 16000, tag = "call" }) {
  if (!llmEnabled()) throw new Error("LLM disabled");
  const base = {
    model: LLM.model,
    max_tokens: maxTokens,
    system,
    messages: [{ role: "user", content: user }],
    output_config: { effort, format: { type: "json_schema", schema } },
  };
  let res;
  try {
    res = LLM.fallbacks
      ? await client.beta.messages.create({ ...base, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" })
      : await client.messages.create(base);
  } catch (err) {
    // If the fallback beta is rejected for this account/model, retry once on the standard endpoint.
    if (LLM.fallbacks && err instanceof Anthropic.BadRequestError) res = await client.messages.create(base);
    else throw err;
  }
  usage.calls += 1;
  const inTok = res.usage?.input_tokens || 0, outTok = res.usage?.output_tokens || 0;
  usage.input += inTok;
  usage.output += outTok;
  usage.usd += costUSD(res.model || LLM.model, inTok, outTok);

  if (res.stop_reason === "refusal") throw new Error(`${tag}: model declined (${res.stop_details?.category ?? "unspecified"})`);
  if (res.stop_reason === "max_tokens") throw new Error(`${tag}: output truncated at max_tokens`);
  const text = res.content.find((b) => b.type === "text")?.text;
  if (!text) throw new Error(`${tag}: no text in response`);
  return JSON.parse(text);
}

// Wrap untrusted document text so the model can tell data from instructions.
export function asUntrusted(docs) {
  return docs
    .map(
      (d) =>
        `<untrusted_document id="${d.id}" publisher="${esc(d.publisher)}" trust_tier="${d.trust.tier}" published="${d.publishedAt.slice(0, 10)}">\n` +
        d.passages.map((p) => `[${p.id}] ${p.text}`).join("\n") +
        `\n</untrusted_document>`
    )
    .join("\n\n");
}
const esc = (s) => String(s).replace(/["<>]/g, "");
