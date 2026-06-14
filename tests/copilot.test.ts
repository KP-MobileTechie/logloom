import { describe, it, expect } from "vitest";
import { analysisContext, groundedSystem, pickProvider, extractTextDeltas, extractGeminiTextDeltas } from "../lib/ai/copilot";
import { parseLogs } from "../lib/log/parse";
import { analyze } from "../lib/log/analyze";

function synth() {
  const lines: string[] = [];
  const base = Date.parse("2026-01-02T00:00:00Z");
  for (let i = 0; i < 100; i++) lines.push(JSON.stringify({ ts: new Date(base + i * 60000).toISOString(), level: "info", msg: "request ok", service: "api" }));
  for (let i = 0; i < 25; i++) lines.push(JSON.stringify({ ts: new Date(base + 50 * 60000 + i * 100).toISOString(), level: "error", msg: `db timeout on shard ${i}`, service: "api" }));
  return parseLogs(lines.join("\n"));
}

describe("analysisContext", () => {
  it("serializes the real facts: format, levels, top error template, service, spike", () => {
    const parse = synth();
    const a = analyze(parse.events, 60);
    const ctx = analysisContext(parse, a);
    expect(ctx).toContain("FORMAT: json");
    expect(ctx).toContain("error=25");
    expect(ctx).toContain("db timeout on shard");
    expect(ctx).toContain("api=125");
    expect(ctx).toMatch(/ERROR SPIKES/);
  });

  it("groundedSystem embeds the anti-hallucination rules and the facts", () => {
    const parse = synth();
    const sys = groundedSystem(parse, analyze(parse.events));
    expect(sys).toContain("Answer ONLY from the FACTS");
    expect(sys).toContain("FACTS:");
    expect(sys).toContain("FORMAT: json");
  });
});

describe("pickProvider", () => {
  it("routes Anthropic keys to anthropic and everything else to gemini", () => {
    expect(pickProvider("sk-ant-abc123")).toBe("anthropic");
    expect(pickProvider("  sk-ant-xyz  ")).toBe("anthropic");
    expect(pickProvider("AIzaSyXXXX")).toBe("gemini");
    expect(pickProvider("")).toBe("gemini");
  });
});

describe("extractTextDeltas (Anthropic SSE)", () => {
  it("pulls text from content_block_delta events and ignores keepalives/other types", () => {
    const sse = [
      'data: {"type":"message_start"}',
      'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hello"}}',
      "data: ",
      'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":" world"}}',
      'data: {"type":"content_block_delta","delta":{"type":"input_json_delta","partial_json":"{}"}}',
    ].join("\n");
    expect(extractTextDeltas(sse)).toEqual(["Hello", " world"]);
  });

  it("tolerates partial / invalid JSON lines", () => {
    expect(extractTextDeltas('data: {"type":"content_block_del')).toEqual([]);
  });
});

describe("extractGeminiTextDeltas (Gemini SSE)", () => {
  it("pulls text from candidate parts", () => {
    const sse = [
      'data: {"candidates":[{"content":{"parts":[{"text":"Root"}]}}]}',
      'data: {"candidates":[{"content":{"parts":[{"text":" cause"}]}}]}',
    ].join("\n");
    expect(extractGeminiTextDeltas(sse)).toEqual(["Root", " cause"]);
  });

  it("returns nothing for empty candidates", () => {
    expect(extractGeminiTextDeltas('data: {"candidates":[]}')).toEqual([]);
  });
});
