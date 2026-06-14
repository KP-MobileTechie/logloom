import { describe, it, expect } from "vitest";
import { parseLogs, detectFormat, normalizeLevel, parseTimestamp } from "../lib/log/parse";
import { analyze, templateMessage } from "../lib/log/analyze";

describe("normalizeLevel", () => {
  it("maps common spellings to canonical levels", () => {
    expect(normalizeLevel("ERROR")).toBe("error");
    expect(normalizeLevel("fatal")).toBe("error");
    expect(normalizeLevel("WARNING")).toBe("warn");
    expect(normalizeLevel("info")).toBe("info");
    expect(normalizeLevel("DEBUG")).toBe("debug");
    expect(normalizeLevel("trace")).toBe("trace");
    expect(normalizeLevel("???")).toBe("other");
  });
});

describe("parseTimestamp", () => {
  it("handles ISO strings, epoch seconds and ms", () => {
    expect(parseTimestamp("2026-01-02T03:04:05Z")).toBe(Date.parse("2026-01-02T03:04:05Z"));
    expect(parseTimestamp(1_700_000_000)).toBe(1_700_000_000_000); // seconds → ms
    expect(parseTimestamp(1_700_000_000_000)).toBe(1_700_000_000_000); // ms unchanged
    expect(parseTimestamp("nonsense")).toBeNull();
  });
});

describe("detectFormat", () => {
  it("detects json, logfmt and text", () => {
    expect(detectFormat(['{"level":"info","msg":"hi"}'])).toBe("json");
    expect(detectFormat(["level=info msg=hi ts=1700000000"])).toBe("logfmt");
    expect(detectFormat(["2026-01-02T03:04:05Z ERROR boom"])).toBe("text");
  });
});

describe("parseLogs", () => {
  it("parses JSON logs with ts/level/message/service", () => {
    const text = [
      '{"timestamp":"2026-01-02T03:04:05Z","level":"error","msg":"db down","service":"api"}',
      '{"timestamp":"2026-01-02T03:04:06Z","level":"info","msg":"ok","service":"api"}',
    ].join("\n");
    const r = parseLogs(text);
    expect(r.format).toBe("json");
    expect(r.total).toBe(2);
    expect(r.parsed).toBe(2);
    expect(r.withTs).toBe(2);
    expect(r.events[0]).toMatchObject({ level: "error", message: "db down", service: "api" });
    expect(r.events[0].ts).toBe(Date.parse("2026-01-02T03:04:05Z"));
  });

  it("parses logfmt lines", () => {
    const r = parseLogs('level=warn msg="disk almost full" host=web1');
    expect(r.format).toBe("logfmt");
    expect(r.events[0].level).toBe("warn");
    expect(r.events[0].message).toBe("disk almost full");
    expect(r.events[0].fields.host).toBe("web1");
  });

  it("parses plain text with leading timestamp and level", () => {
    const r = parseLogs("[2026-01-02 03:04:05] ERROR: something failed");
    expect(r.format).toBe("text");
    expect(r.events[0].level).toBe("error");
    expect(r.events[0].ts).not.toBeNull();
  });

  it("skips blank lines", () => {
    expect(parseLogs("\n\n").total).toBe(0);
  });
});

describe("templateMessage", () => {
  it("collapses ids, numbers, ips and uuids so similar errors group", () => {
    const a = templateMessage("request 12345 to 10.0.0.1 failed in 250ms");
    const b = templateMessage("request 99 to 192.168.1.9 failed in 13ms");
    expect(a).toBe(b);
    expect(templateMessage("user 550e8400-e29b-41d4-a716-446655440000 not found")).toContain("<uuid>");
  });
});

describe("analyze", () => {
  function synth(): string {
    const lines: string[] = [];
    const base = Date.parse("2026-01-02T00:00:00Z");
    // 100 minutes of mostly-info traffic...
    for (let i = 0; i < 100; i++) {
      lines.push(JSON.stringify({ ts: new Date(base + i * 60000).toISOString(), level: "info", msg: "request ok", service: "api" }));
    }
    // ...with a burst of errors around minute 50 (the spike).
    for (let i = 0; i < 25; i++) {
      lines.push(JSON.stringify({ ts: new Date(base + 50 * 60000 + i * 100).toISOString(), level: "error", msg: `db timeout on shard ${i}`, service: "api" }));
    }
    return lines.join("\n");
  }

  it("computes level mix, buckets, groups, services and detects the spike", () => {
    const { events } = parseLogs(synth());
    const a = analyze(events, 60);
    expect(a.total).toBe(125);
    expect(a.levelCounts.error).toBe(25);
    expect(a.levelCounts.info).toBe(100);
    expect(a.span).not.toBeNull();
    expect(a.buckets.length).toBe(60);
    expect(a.services[0]).toMatchObject({ service: "api" });
    // The 25 "db timeout on shard <n>" errors collapse into one group.
    expect(a.errorGroups[0].count).toBe(25);
    expect(a.errorGroups[0].template).toContain("db timeout on shard");
    // The error burst is detected as a spike.
    expect(a.spikes.length).toBeGreaterThan(0);
    expect(a.spikes[0].errors).toBeGreaterThanOrEqual(10);
    expect(a.errorRate).toBeCloseTo(25 / 125, 5);
  });

  it("handles events with no timestamps (no buckets, no spikes)", () => {
    const { events } = parseLogs("ERROR boom\nINFO ok");
    const a = analyze(events);
    expect(a.buckets.length).toBe(0);
    expect(a.spikes).toEqual([]);
    expect(a.total).toBe(2);
  });
});
