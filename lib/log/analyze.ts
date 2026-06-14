// ---------------------------------------------------------------------------
// analyze.ts — turn normalized LogEvents into insight: level mix, a time
// histogram, grouped error templates, services, and error-rate SPIKES (buckets
// where errors jump far above the baseline). Pure and deterministic.
// ---------------------------------------------------------------------------

import type { LogEvent, LogLevel } from "./types";

export interface TimeBucket {
  t: number; // bucket start, epoch ms
  total: number;
  errors: number;
}

export interface ErrorGroup {
  template: string;
  count: number;
  sample: string;
  level: LogLevel;
}

export interface Spike {
  t: number;
  errors: number;
  /** How many standard deviations above the mean. */
  zScore: number;
}

export interface Analysis {
  levelCounts: Record<LogLevel, number>;
  buckets: TimeBucket[];
  errorGroups: ErrorGroup[];
  services: { service: string; count: number }[];
  spikes: Spike[];
  span: { start: number; end: number } | null;
  total: number;
  errorRate: number; // 0..1
}

/** Collapse the variable parts of a message so similar errors group together. */
export function templateMessage(msg: string): string {
  return msg
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "<uuid>")
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, "<ip>")
    .replace(/0x[0-9a-f]+/gi, "<hex>")
    .replace(/\d+(?:[.,:]\d+)*/g, "<n>")
    .replace(/"(?:[^"\\]|\\.)*"/g, '"<s>"')
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 140);
}

function emptyLevels(): Record<LogLevel, number> {
  return { error: 0, warn: 0, info: 0, debug: 0, trace: 0, other: 0 };
}

export function analyze(events: LogEvent[], bucketCount = 60): Analysis {
  const levelCounts = emptyLevels();
  for (const e of events) levelCounts[e.level]++;

  const tsList = events.map((e) => e.ts).filter((t): t is number => t !== null);
  const span = tsList.length ? { start: Math.min(...tsList), end: Math.max(...tsList) } : null;

  // Time buckets.
  const buckets: TimeBucket[] = [];
  if (span && span.end > span.start) {
    const width = (span.end - span.start) / bucketCount;
    for (let i = 0; i < bucketCount; i++) buckets.push({ t: span.start + i * width, total: 0, errors: 0 });
    for (const e of events) {
      if (e.ts === null) continue;
      let idx = Math.floor((e.ts - span.start) / width);
      if (idx >= bucketCount) idx = bucketCount - 1;
      if (idx < 0) idx = 0;
      buckets[idx].total++;
      if (e.level === "error") buckets[idx].errors++;
    }
  }

  // Error/warn grouping by template.
  const groups = new Map<string, ErrorGroup>();
  for (const e of events) {
    if (e.level !== "error" && e.level !== "warn") continue;
    const template = templateMessage(e.message);
    const g = groups.get(template);
    if (g) g.count++;
    else groups.set(template, { template, count: 1, sample: e.message.slice(0, 200), level: e.level });
  }
  const errorGroups = [...groups.values()].sort((a, b) => b.count - a.count).slice(0, 20);

  // Services.
  const svc = new Map<string, number>();
  for (const e of events) if (e.service) svc.set(e.service, (svc.get(e.service) ?? 0) + 1);
  const services = [...svc.entries()].map(([service, count]) => ({ service, count })).sort((a, b) => b.count - a.count).slice(0, 20);

  // Spikes: error-count buckets far above the mean (z-score).
  const spikes: Spike[] = [];
  const errSeries = buckets.map((b) => b.errors);
  if (errSeries.length >= 4) {
    const mean = errSeries.reduce((s, n) => s + n, 0) / errSeries.length;
    const variance = errSeries.reduce((s, n) => s + (n - mean) ** 2, 0) / errSeries.length;
    const std = Math.sqrt(variance);
    if (std > 0) {
      for (const b of buckets) {
        const z = (b.errors - mean) / std;
        if (z >= 2 && b.errors >= 3) spikes.push({ t: b.t, errors: b.errors, zScore: Math.round(z * 10) / 10 });
      }
    }
  }
  spikes.sort((a, b) => b.errors - a.errors);

  const total = events.length;
  const errorRate = total ? levelCounts.error / total : 0;

  return { levelCounts, buckets, errorGroups, services, spikes, span, total, errorRate };
}
