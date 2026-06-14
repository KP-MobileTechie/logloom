/// <reference lib="webworker" />
// ---------------------------------------------------------------------------
// worker.ts — parse + analyze a log file off the main thread, so dropping a
// 100MB log never freezes the UI. Posts back only the slim summary + analysis
// (never the full event array, which could be huge to structured-clone). The
// page falls back to synchronous parsing if the worker is unavailable.
// ---------------------------------------------------------------------------

import { parseLogs } from "./parse";
import { analyze } from "./analyze";

self.onmessage = (e: MessageEvent<string>) => {
  const post = (self as unknown as DedicatedWorkerGlobalScope).postMessage.bind(self);
  try {
    const parse = parseLogs(e.data);
    const analysis = analyze(parse.events);
    post({ ok: true, summary: { format: parse.format, total: parse.total, parsed: parse.parsed, withTs: parse.withTs }, analysis });
  } catch (err) {
    post({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
