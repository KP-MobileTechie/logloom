# Logloom

> Drop a log file. See what happened. Nothing uploaded.

Logloom turns a raw log file (JSON logs, logfmt, or plain text) into an instant, explorable picture of what your system did: a timeline, error spikes, grouped error templates, and per-service breakdowns — parsed **100% in your browser**, so sketchy production logs never leave your machine. A grounded AI copilot (BYO key) then answers "what caused the 2am burst?" citing the actual lines.

Same DNA as its sibling [RepoReel](../reporeel): a deterministic, tested, client-side engine + a beautiful visualization + a grounded AI layer, $0 to run, privacy-first.

---

## Status (handoff)

**Built and verified — the deterministic engine (10/10 tests pass, `tsc` clean):**

- `lib/log/types.ts` — `LogEvent` (the normalized shape every parser emits) + `ParseResult`.
- `lib/log/parse.ts` — `parseLogs(text)`: auto-detects format (`detectFormat`), normalizes JSON-per-line / logfmt / plain-text lines into `LogEvent`s. Helpers: `normalizeLevel`, `parseTimestamp` (ISO / epoch-seconds / epoch-ms).
- `lib/log/analyze.ts` — `analyze(events)`: level mix, time-bucketed histogram, **error templating** (`templateMessage` collapses numbers/IPs/UUIDs/hex so "the same error" groups), top error groups, services, and **error-rate spike detection** (z-score over buckets). `span`, `errorRate`.
- `tests/engine.test.ts` — 10 tests: format detection, all three parsers, timestamp/level normalization, templating, and a synthetic "100 min info traffic + error burst" that asserts the spike is detected and grouped.

Run: `npm install && npm test` (and `npm run typecheck`).

## What's left (next session, in priority order)

1. **UI** — scaffold Next.js (static export) + Tailwind, mirroring RepoReel's setup. A drag-and-drop dropzone (read file client-side via `FileReader` / `text()`), then render: a timeline/spike chart, an error-group list, a per-service breakdown, and a "galaxy" or treemap of services/errors (can reuse RepoReel's WebGL/treemap patterns). Everything client-side.
2. **Grounded AI copilot** — copy RepoReel's `lib/ai/copilot.ts` pattern verbatim: serialize the `Analysis` into a FACTS block, BYO Anthropic/Gemini key (in memory only), streaming, multi-turn, anti-hallucination grounding. Question prompts: "what caused the spike at <time>", "summarize the errors", "is this healthy".
3. **Performance** — move `parseLogs` into a Web Worker and stream/chunk for 100MB+ files (the standout engineering story); add virtualization for long lists.
4. **Polish** — sample logs to try instantly (like RepoReel's demos), shareable/exportable summary, embed view.

## Architecture principles (keep these)

- **Deterministic core, fully unit-tested** — pure functions in `lib/log/`; the UI is a thin renderer over `parseLogs` → `analyze`.
- **$0, client-side, privacy-first** — no backend, nothing uploaded; the AI layer is opt-in BYO-key, held in memory only.
- **Format-agnostic** — the analysis never cares which parser produced the events.

## Conventions (from the portfolio)

- Commits/pushes via the owner's `gh` CLI under the `krunal85` identity only — never Co-Authored-By Claude. Commit only when asked.
- No em dashes in docs/content (use colons/commas).
