// ---------------------------------------------------------------------------
// ai/copilot.ts — Logloom's grounded root-cause copilot. The deterministic
// Analysis (error groups, spikes, services, level mix) is serialized into the
// prompt as ground truth and the model is told to answer ONLY from it and cite
// templates/timestamps — so it reasons about the actual log, not hallucinated
// events. BYO API key, held in memory only: nothing is sent anywhere unless the
// user opts in with their own Anthropic or Gemini key.
//
// Pure helpers (`analysisContext`, `pickProvider`, the SSE parsers) are
// unit-tested; the streaming fetch wrappers are browser-only plumbing.
// ---------------------------------------------------------------------------

import type { Analysis } from "@/lib/log/analyze";

/** The minimal parse facts the copilot grounds on (works for both the full
 *  ParseResult and the slim ParseSummary the worker posts back). */
export interface ParseFacts {
  format: string;
  total: number;
  parsed: number;
}

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface AskOptions {
  apiKey: string;
  model?: string;
  signal?: AbortSignal;
}

function fmt(ms: number): string {
  return new Date(ms).toISOString();
}

/** Serialize the analysis into a compact, factual context block for grounding. */
export function analysisContext(parse: ParseFacts, a: Analysis): string {
  const L: string[] = [];
  L.push(`FORMAT: ${parse.format}; ${parse.total} lines, ${parse.parsed} structured; error rate ${(a.errorRate * 100).toFixed(1)}%.`);
  if (a.span) L.push(`TIME SPAN: ${fmt(a.span.start)} to ${fmt(a.span.end)}.`);
  L.push(`LEVELS: ${Object.entries(a.levelCounts).filter(([, n]) => n).map(([k, n]) => `${k}=${n}`).join(", ")}`);
  if (a.errorGroups.length) {
    L.push("TOP ERRORS/WARNINGS (grouped by template):");
    for (const g of a.errorGroups.slice(0, 12)) L.push(`- ${g.count}x [${g.level}] ${g.sample} (template: ${g.template})`);
  }
  if (a.services.length) L.push(`SERVICES: ${a.services.map((s) => `${s.service}=${s.count}`).join(", ")}`);
  if (a.spikes.length) {
    L.push("ERROR SPIKES:");
    for (const s of a.spikes.slice(0, 10)) L.push(`- ${fmt(s.t)}: ${s.errors} errors (${s.zScore} sigma above baseline)`);
  }
  return L.join("\n");
}

const SYSTEM = `You are Logloom, an expert SRE analyzing a log file for someone triaging an incident.
You are given FACTS extracted deterministically from the user's log. Rules:
- Answer ONLY from the FACTS. Do not invent log lines, services, or timestamps.
- Focus on root cause: what spiked, when, in which service, and what to investigate next.
- Cite specific error templates and timestamps from the FACTS.
- If the FACTS don't answer the question, say so and point to what in the log to look at.
- Be concise and concrete.`;

/** The constant grounding for a multi-turn conversation. */
export function groundedSystem(parse: ParseFacts, a: Analysis): string {
  return `${SYSTEM}\n\nFACTS:\n${analysisContext(parse, a)}`;
}

// ── Provider routing ─────────────────────────────────────────────────────────

export function pickProvider(apiKey: string): "anthropic" | "gemini" {
  return apiKey.trim().startsWith("sk-ant") ? "anthropic" : "gemini";
}

export function extractTextDeltas(eventText: string): string[] {
  const out: string[] = [];
  for (const line of eventText.split("\n")) {
    const t = line.trim();
    if (!t.startsWith("data:")) continue;
    const json = t.slice(5).trim();
    if (!json || json === "[DONE]") continue;
    try {
      const evt = JSON.parse(json) as { type?: string; delta?: { type?: string; text?: string } };
      if (evt.type === "content_block_delta" && evt.delta?.type === "text_delta" && evt.delta.text) out.push(evt.delta.text);
    } catch {
      /* keepalive / partial */
    }
  }
  return out;
}

export function extractGeminiTextDeltas(eventText: string): string[] {
  const out: string[] = [];
  for (const line of eventText.split("\n")) {
    const t = line.trim();
    if (!t.startsWith("data:")) continue;
    const json = t.slice(5).trim();
    if (!json || json === "[DONE]") continue;
    try {
      const evt = JSON.parse(json) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
      for (const p of evt.candidates?.[0]?.content?.parts ?? []) if (p.text) out.push(p.text);
    } catch {
      /* partial */
    }
  }
  return out;
}

async function pump(body: ReadableStream<Uint8Array>, extract: (s: string) => string[], onText: (d: string) => void): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const nl = buf.lastIndexOf("\n");
    if (nl >= 0) {
      for (const t of extract(buf.slice(0, nl))) onText(t);
      buf = buf.slice(nl + 1);
    }
  }
  for (const t of extract(buf)) onText(t);
}

export async function streamAnthropic(system: string, messages: ChatMessage[], opts: AskOptions, onText: (d: string) => void): Promise<void> {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": opts.apiKey,
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
    },
    body: JSON.stringify({ model: opts.model || "claude-haiku-4-5-20251001", max_tokens: 1024, stream: true, system, messages }),
    signal: opts.signal,
  });
  if (!res.ok || !res.body) throw new Error(`Anthropic API error ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
  await pump(res.body, extractTextDeltas, onText);
}

export async function streamGemini(system: string, messages: ChatMessage[], opts: AskOptions, onText: (d: string) => void): Promise<void> {
  const model = opts.model || "gemini-2.0-flash";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse&key=${encodeURIComponent(opts.apiKey)}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      system_instruction: { parts: [{ text: system }] },
      contents: messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
      generationConfig: { maxOutputTokens: 1024 },
    }),
    signal: opts.signal,
  });
  if (!res.ok || !res.body) throw new Error(`Gemini API error ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
  await pump(res.body, extractGeminiTextDeltas, onText);
}

export async function streamCopilot(system: string, messages: ChatMessage[], opts: AskOptions, onText: (d: string) => void): Promise<void> {
  return pickProvider(opts.apiKey) === "anthropic" ? streamAnthropic(system, messages, opts, onText) : streamGemini(system, messages, opts, onText);
}
