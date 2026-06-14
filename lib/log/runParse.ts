// ---------------------------------------------------------------------------
// runParse.ts — run parse + analyze off the main thread via a Web Worker so a
// 100MB log never freezes the UI. Falls back to synchronous parsing when
// Workers are unavailable (older browsers, the static export at build time, or
// if the worker fails to spawn). Returns the slim summary the dashboard needs.
// ---------------------------------------------------------------------------

import { parseLogs } from "./parse";
import { analyze, type Analysis } from "./analyze";
import type { LogFormat } from "./types";

export interface ParseSummary {
  format: LogFormat;
  total: number;
  parsed: number;
  withTs: number;
}

export interface ParseOutcome {
  summary: ParseSummary;
  analysis: Analysis;
}

function runSync(text: string): ParseOutcome {
  const parse = parseLogs(text);
  return { summary: { format: parse.format, total: parse.total, parsed: parse.parsed, withTs: parse.withTs }, analysis: analyze(parse.events) };
}

/** Parse + analyze, preferring a Web Worker and falling back to the main thread. */
export function runParse(text: string): Promise<ParseOutcome> {
  if (typeof Worker === "undefined") return Promise.resolve(runSync(text));
  return new Promise((resolve) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    } catch {
      resolve(runSync(text));
      return;
    }
    const done = (out: ParseOutcome) => {
      worker.terminate();
      resolve(out);
    };
    worker.onmessage = (e: MessageEvent<{ ok: boolean; summary?: ParseSummary; analysis?: Analysis }>) => {
      if (e.data.ok && e.data.summary && e.data.analysis) done({ summary: e.data.summary, analysis: e.data.analysis });
      else done(runSync(text)); // worker errored on this input — retry synchronously
    };
    worker.onerror = () => done(runSync(text));
    worker.postMessage(text);
  });
}
