"use client";

// ---------------------------------------------------------------------------
// Logloom dashboard. Drop / paste a log file → parse + analyze in a Web Worker
// (so 100MB logs never freeze the UI) → render the level mix, a timeline with
// error spikes, grouped error templates, per-service counts, a grounded AI
// root-cause copilot, and a downloadable Markdown summary. Nothing is uploaded.
// ---------------------------------------------------------------------------

import { useCallback, useMemo, useState } from "react";
import { runParse, type ParseSummary } from "@/lib/log/runParse";
import { toMarkdown } from "@/lib/log/summary";
import { SAMPLES } from "@/lib/log/samples";
import type { Analysis } from "@/lib/log/analyze";
import type { LogLevel } from "@/lib/log/types";
import { Copilot } from "@/components/Copilot";

const LEVEL_COLOR: Record<LogLevel, string> = {
  error: "#f87171",
  warn: "#fbbf24",
  info: "#60a5fa",
  debug: "#94a3b8",
  trace: "#a78bfa",
  other: "#6b7280",
};

interface Loaded {
  name: string;
  summary: ParseSummary;
  analysis: Analysis;
}

function fmtTime(ms: number): string {
  return new Date(ms).toLocaleString();
}

export default function Home() {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [dragging, setDragging] = useState(false);
  const [paste, setPaste] = useState("");
  const [busy, setBusy] = useState(false);

  const process = useCallback(async (text: string, name: string) => {
    if (!text.trim()) return;
    setBusy(true);
    try {
      const { summary, analysis } = await runParse(text);
      setLoaded({ name, summary, analysis });
    } finally {
      setBusy(false);
    }
  }, []);

  const onFiles = useCallback(
    async (files: FileList | null) => {
      const f = files?.[0];
      if (!f) return;
      await process(await f.text(), f.name);
    },
    [process],
  );

  if (!loaded) {
    return (
      <main className="mx-auto flex min-h-screen max-w-3xl flex-col items-center justify-center gap-8 p-6">
        <div className="text-center">
          <h1 className="text-4xl font-bold tracking-tight sm:text-6xl">Logloom</h1>
          <p className="mt-4 text-lg text-zinc-400">
            Drop a log file. See the timeline, the error spikes, and what actually broke.
          </p>
          <p className="mt-1 text-sm text-zinc-500">100% in your browser. Nothing uploaded.</p>
        </div>

        <label
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            void onFiles(e.dataTransfer.files);
          }}
          className={`flex w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed p-12 text-center transition ${
            dragging ? "border-blue-400 bg-blue-400/10" : "border-zinc-700 hover:border-zinc-500"
          }`}
        >
          <span className="text-zinc-300">Drop a .log / .json / .txt file here, or click to choose</span>
          <span className="text-xs text-zinc-500">JSON-per-line, logfmt, or plain text — auto-detected</span>
          <input type="file" className="hidden" accept=".log,.txt,.json,.jsonl,.ndjson,text/*" onChange={(e) => void onFiles(e.target.files)} />
        </label>

        <div className="w-full">
          <textarea
            value={paste}
            onChange={(e) => setPaste(e.target.value)}
            placeholder="…or paste log lines here"
            rows={4}
            className="w-full resize-y rounded-xl border border-zinc-700 bg-zinc-900/60 p-3 text-sm text-zinc-200 placeholder:text-zinc-600 focus:border-blue-400 focus:outline-none"
          />
          <div className="mt-2 flex items-center gap-2">
            <button
              type="button"
              disabled={!paste.trim() || busy}
              onClick={() => void process(paste, "pasted")}
              className="rounded-lg bg-blue-500 px-4 py-2 text-sm font-medium text-white transition hover:brightness-110 disabled:opacity-40"
            >
              {busy ? "Analyzing…" : "Analyze"}
            </button>
          </div>
        </div>

        <div className="w-full">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-zinc-500">Or try a sample</p>
          <div className="grid gap-2 sm:grid-cols-3">
            {SAMPLES.map((s) => (
              <button
                key={s.id}
                type="button"
                disabled={busy}
                onClick={() => void process(s.make(), s.name)}
                className="rounded-xl border border-zinc-700 p-3 text-left transition hover:border-zinc-500 disabled:opacity-40"
              >
                <span className="block text-sm text-zinc-200">{s.label}</span>
                <span className="mt-0.5 block text-xs text-zinc-500">{s.description}</span>
              </button>
            ))}
          </div>
        </div>
      </main>
    );
  }

  return <Dashboard loaded={loaded} onReset={() => setLoaded(null)} />;
}

function downloadSummary(loaded: Loaded) {
  const md = toMarkdown(loaded.name, loaded.summary, loaded.analysis);
  const blob = new Blob([md], { type: "text/markdown" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${loaded.name.replace(/\.[^.]+$/, "")}-summary.md`;
  a.click();
  URL.revokeObjectURL(url);
}

function Dashboard({ loaded, onReset }: { loaded: Loaded; onReset: () => void }) {
  const { name, summary, analysis: a } = loaded;
  const maxBucket = useMemo(() => Math.max(1, ...a.buckets.map((b) => b.total)), [a.buckets]);
  const spikeSet = useMemo(() => new Set(a.spikes.map((s) => s.t)), [a.spikes]);
  const levelTotal = Object.values(a.levelCounts).reduce((s, n) => s + n, 0) || 1;

  return (
    <main className="mx-auto max-w-5xl space-y-6 p-6">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 pb-4">
        <div>
          <h1 className="text-xl font-semibold">
            Logloom <span className="text-zinc-500">·</span> <span className="text-zinc-300">{name}</span>
          </h1>
          <p className="mt-1 text-xs text-zinc-500">
            {summary.format} · {summary.total.toLocaleString()} lines · {summary.parsed.toLocaleString()} structured ·{" "}
            {(a.errorRate * 100).toFixed(1)}% errors
            {a.span && ` · ${fmtTime(a.span.start)} → ${fmtTime(a.span.end)}`}
          </p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => downloadSummary(loaded)} className="rounded-lg border border-zinc-700 px-3 py-1.5 text-sm text-zinc-300 hover:border-zinc-500">
            ↓ summary
          </button>
          <button type="button" onClick={onReset} className="rounded-lg border border-zinc-700 px-3 py-1.5 text-sm text-zinc-300 hover:border-zinc-500">
            ← new file
          </button>
        </div>
      </header>

      {/* Level mix */}
      <section>
        <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-zinc-500">Levels</h2>
        <div className="flex h-3 w-full overflow-hidden rounded-full">
          {(Object.keys(a.levelCounts) as LogLevel[]).map((lvl) =>
            a.levelCounts[lvl] ? (
              <div key={lvl} style={{ width: `${(a.levelCounts[lvl] / levelTotal) * 100}%`, background: LEVEL_COLOR[lvl] }} title={`${lvl}: ${a.levelCounts[lvl]}`} />
            ) : null,
          )}
        </div>
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-zinc-400">
          {(Object.keys(a.levelCounts) as LogLevel[]).map((lvl) =>
            a.levelCounts[lvl] ? (
              <li key={lvl} className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm" style={{ background: LEVEL_COLOR[lvl] }} />
                {lvl} {a.levelCounts[lvl].toLocaleString()}
              </li>
            ) : null,
          )}
        </ul>
      </section>

      {/* Timeline */}
      {a.buckets.length > 0 && (
        <section>
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-zinc-500">
            Timeline {a.spikes.length > 0 && <span className="text-red-400">· {a.spikes.length} spike{a.spikes.length === 1 ? "" : "s"}</span>}
          </h2>
          <div className="flex h-32 items-end gap-px rounded-lg border border-zinc-800 bg-zinc-900/40 p-2">
            {a.buckets.map((b, i) => {
              const isSpike = spikeSet.has(b.t);
              const h = (b.total / maxBucket) * 100;
              const errH = b.total ? (b.errors / b.total) * h : 0;
              return (
                <div key={i} className="relative flex flex-1 items-end" style={{ height: "100%" }} title={`${fmtTime(b.t)} · ${b.total} events, ${b.errors} errors`}>
                  <div className="w-full rounded-t bg-zinc-600" style={{ height: `${h}%` }}>
                    <div className="w-full rounded-t" style={{ height: `${h ? (errH / h) * 100 : 0}%`, background: isSpike ? "#ef4444" : "#f87171" }} />
                  </div>
                  {isSpike && <span className="absolute -top-1 left-1/2 -translate-x-1/2 text-[8px] text-red-400">▲</span>}
                </div>
              );
            })}
          </div>
        </section>
      )}

      <div className="grid gap-6 md:grid-cols-2">
        {/* Error groups */}
        {a.errorGroups.length > 0 && (
          <section>
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-zinc-500">Top errors &amp; warnings</h2>
            <ul className="space-y-1.5">
              {a.errorGroups.map((g) => (
                <li key={g.template} className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-2.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-sm text-zinc-200" title={g.sample}>{g.sample}</span>
                    <span className="shrink-0 text-xs font-semibold" style={{ color: LEVEL_COLOR[g.level] }}>{g.count}×</span>
                  </div>
                  <code className="mt-0.5 block truncate text-[11px] text-zinc-500" title={g.template}>{g.template}</code>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Services + spikes */}
        <section className="space-y-6">
          {a.services.length > 0 && (
            <div>
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-zinc-500">Services</h2>
              <ul className="space-y-1 text-sm">
                {a.services.map((s) => (
                  <li key={s.service} className="flex justify-between gap-2">
                    <span className="truncate text-zinc-300">{s.service}</span>
                    <span className="shrink-0 tabular-nums text-zinc-500">{s.count.toLocaleString()}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {a.spikes.length > 0 && (
            <div>
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-zinc-500">Error spikes</h2>
              <ul className="space-y-1 text-sm">
                {a.spikes.slice(0, 8).map((s) => (
                  <li key={s.t} className="flex justify-between gap-2">
                    <span className="truncate text-zinc-300">{fmtTime(s.t)}</span>
                    <span className="shrink-0 tabular-nums text-red-400">{s.errors} errors · {s.zScore}σ</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      </div>

      <Copilot parse={summary} analysis={a} />

      <p className="pt-2 text-center text-[11px] text-zinc-600">Parsed entirely in your browser. Nothing was uploaded.</p>
    </main>
  );
}
