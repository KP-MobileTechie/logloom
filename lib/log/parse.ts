// ---------------------------------------------------------------------------
// parse.ts — auto-detect a log file's format (JSON-per-line / logfmt / plain
// text) and normalize every line into a LogEvent. Pure and deterministic so it
// is fully unit-tested and can run in a Web Worker over a huge file.
// ---------------------------------------------------------------------------

import type { LogEvent, LogFormat, LogLevel, ParseResult } from "./types";

const TS_KEYS = ["timestamp", "ts", "time", "@timestamp", "datetime", "date"];
const LEVEL_KEYS = ["level", "severity", "lvl", "loglevel", "log_level"];
const MSG_KEYS = ["message", "msg", "log", "text", "event"];
const SVC_KEYS = ["service", "svc", "app", "application", "logger", "name", "component"];

export function normalizeLevel(s: string | undefined): LogLevel {
  const v = (s ?? "").toLowerCase();
  if (/(^|[^a-z])(error|err|fatal|crit|critical|panic|alert|emerg)/.test(v)) return "error";
  if (/(^|[^a-z])(warn|warning)/.test(v)) return "warn";
  if (/(^|[^a-z])(info|notice)/.test(v)) return "info";
  if (/(^|[^a-z])(debug)/.test(v)) return "debug";
  if (/(^|[^a-z])(trace|verbose)/.test(v)) return "trace";
  return "other";
}

/** Parse a timestamp from a string or number into epoch ms, or null. */
export function parseTimestamp(v: unknown): number | null {
  if (typeof v === "number" && isFinite(v)) {
    // Heuristic: seconds vs milliseconds (10-digit vs 13-digit).
    return v < 1e12 ? Math.round(v * 1000) : Math.round(v);
  }
  if (typeof v === "string" && v) {
    const n = Number(v);
    if (isFinite(n) && /^\d+(\.\d+)?$/.test(v)) return n < 1e12 ? Math.round(n * 1000) : Math.round(n);
    const d = Date.parse(v);
    if (isFinite(d)) return d;
  }
  return null;
}

function firstKey(obj: Record<string, unknown>, keys: string[]): unknown {
  for (const k of keys) {
    if (k in obj && obj[k] != null && obj[k] !== "") return obj[k];
    // case-insensitive fallback
    const found = Object.keys(obj).find((o) => o.toLowerCase() === k);
    if (found && obj[found] != null && obj[found] !== "") return obj[found];
  }
  return undefined;
}

function toFields(obj: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v == null) continue;
    out[k] = typeof v === "object" ? JSON.stringify(v) : String(v);
  }
  return out;
}

// ── logfmt: key=value key="quoted value" ─────────────────────────────────────
const LOGFMT_RE = /(\w[\w.-]*)=("(?:[^"\\]|\\.)*"|\S+)/g;

function parseLogfmt(line: string): Record<string, string> | null {
  const fields: Record<string, string> = {};
  let m: RegExpExecArray | null;
  LOGFMT_RE.lastIndex = 0;
  while ((m = LOGFMT_RE.exec(line)) !== null) {
    let val = m[2];
    if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1).replace(/\\"/g, '"');
    fields[m[1]] = val;
  }
  return Object.keys(fields).length >= 2 ? fields : null;
}

// ── plain text: optional leading timestamp + a level keyword + message ───────
const TEXT_TS = /^\s*\[?(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?)\]?\s*/;
const TEXT_LEVEL = /\b(ERROR|ERR|FATAL|CRITICAL|CRIT|PANIC|WARN(?:ING)?|INFO|NOTICE|DEBUG|TRACE|VERBOSE)\b/i;

function parseTextLine(line: string): LogEvent {
  let rest = line;
  let ts: number | null = null;
  const tm = rest.match(TEXT_TS);
  if (tm) {
    ts = parseTimestamp(tm[1]);
    rest = rest.slice(tm[0].length);
  }
  const lm = rest.match(TEXT_LEVEL);
  const level = normalizeLevel(lm?.[1]);
  return { ts, level, message: line.trim(), raw: line, fields: {} };
}

function eventFromObject(obj: Record<string, unknown>, raw: string): LogEvent {
  const ts = parseTimestamp(firstKey(obj, TS_KEYS));
  const level = normalizeLevel(firstKey(obj, LEVEL_KEYS) as string | undefined);
  const msgVal = firstKey(obj, MSG_KEYS);
  const svcVal = firstKey(obj, SVC_KEYS);
  const message = msgVal != null ? String(msgVal) : raw.trim();
  const ev: LogEvent = { ts, level, message, raw, fields: toFields(obj) };
  if (svcVal != null) ev.service = String(svcVal);
  return ev;
}

/** Detect the dominant format by sampling the first non-empty lines. */
export function detectFormat(lines: string[]): LogFormat {
  let json = 0;
  let logfmt = 0;
  let n = 0;
  for (const line of lines) {
    const t = line.trim();
    if (!t) continue;
    n++;
    if (n > 50) break;
    if ((t.startsWith("{") && t.endsWith("}")) || (t.startsWith("[") && t.endsWith("]"))) {
      try {
        JSON.parse(t);
        json++;
        continue;
      } catch {
        /* not json */
      }
    }
    if (parseLogfmt(t)) logfmt++;
  }
  if (json >= Math.max(1, n * 0.5)) return "json";
  if (logfmt >= Math.max(1, n * 0.5)) return "logfmt";
  return "text";
}

/** Parse a whole log file (text blob) into normalized events. */
export function parseLogs(text: string): ParseResult {
  const lines = text.split(/\r?\n/);
  const format = detectFormat(lines);
  const events: LogEvent[] = [];
  let total = 0;
  let parsed = 0;
  let withTs = 0;

  for (const line of lines) {
    if (!line.trim()) continue;
    total++;
    let ev: LogEvent;
    let structured = false;
    if (format === "json") {
      try {
        const obj = JSON.parse(line.trim());
        if (obj && typeof obj === "object" && !Array.isArray(obj)) {
          ev = eventFromObject(obj as Record<string, unknown>, line);
          structured = true;
        } else {
          ev = parseTextLine(line);
        }
      } catch {
        ev = parseTextLine(line);
      }
    } else if (format === "logfmt") {
      const f = parseLogfmt(line);
      if (f) {
        ev = eventFromObject(f, line);
        structured = true;
      } else {
        ev = parseTextLine(line);
      }
    } else {
      ev = parseTextLine(line);
      structured = ev.level !== "other" || ev.ts !== null;
    }
    if (structured) parsed++;
    if (ev.ts !== null) withTs++;
    events.push(ev);
  }

  return { format, events, total, parsed, withTs };
}
