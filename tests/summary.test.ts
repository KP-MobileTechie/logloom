import { describe, it, expect } from "vitest";
import { toMarkdown } from "../lib/log/summary";
import { parseLogs } from "../lib/log/parse";
import { analyze } from "../lib/log/analyze";

function synth() {
  const lines: string[] = [];
  const base = Date.parse("2026-01-02T00:00:00Z");
  for (let i = 0; i < 100; i++) lines.push(JSON.stringify({ ts: new Date(base + i * 60000).toISOString(), level: "info", msg: "request ok", service: "api" }));
  for (let i = 0; i < 25; i++) lines.push(JSON.stringify({ ts: new Date(base + 50 * 60000 + i * 100).toISOString(), level: "error", msg: `db timeout on shard ${i}`, service: "api" }));
  return parseLogs(lines.join("\n"));
}

describe("toMarkdown", () => {
  it("renders a titled report with levels, spikes, errors and services", () => {
    const parse = synth();
    const md = toMarkdown("db-outage.json", { format: parse.format, total: parse.total, parsed: parse.parsed, withTs: parse.withTs }, analyze(parse.events));
    expect(md).toContain("# Logloom summary — db-outage.json");
    expect(md).toContain("Format: `json`");
    expect(md).toContain("## Levels");
    expect(md).toContain("## Error spikes");
    expect(md).toContain("## Top errors & warnings");
    expect(md).toContain("db timeout on shard");
    expect(md).toContain("## Services");
    expect(md).toContain("nothing was uploaded");
  });

  it("is deterministic and omits empty sections", () => {
    const parse = parseLogs("INFO just an info line\nINFO another");
    const a = analyze(parse.events);
    const md1 = toMarkdown("x.log", { format: parse.format, total: parse.total, parsed: parse.parsed, withTs: parse.withTs }, a);
    const md2 = toMarkdown("x.log", { format: parse.format, total: parse.total, parsed: parse.parsed, withTs: parse.withTs }, a);
    expect(md1).toBe(md2);
    expect(md1).not.toContain("## Error spikes");
    expect(md1).not.toContain("## Top errors & warnings");
  });
});
