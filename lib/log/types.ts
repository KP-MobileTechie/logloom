// ---------------------------------------------------------------------------
// Logloom core types. A LogEvent is the normalized shape every parser produces,
// regardless of input format, so the analysis layer is format-agnostic.
// ---------------------------------------------------------------------------

export type LogLevel = "error" | "warn" | "info" | "debug" | "trace" | "other";

export interface LogEvent {
  /** Epoch milliseconds, or null when no timestamp could be parsed. */
  ts: number | null;
  level: LogLevel;
  message: string;
  service?: string;
  /** The original line. */
  raw: string;
  /** Any structured key/value fields extracted from the line. */
  fields: Record<string, string>;
}

export type LogFormat = "json" | "logfmt" | "text";

export interface ParseResult {
  format: LogFormat;
  events: LogEvent[];
  /** Non-empty lines seen. */
  total: number;
  /** Events with a recognized structure (level or fields or ts). */
  parsed: number;
  /** Events that carried a usable timestamp. */
  withTs: number;
}
