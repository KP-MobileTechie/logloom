// ---------------------------------------------------------------------------
// samples.ts — a small library of realistic log files so visitors can try
// Logloom instantly. Each sample exercises a different format + failure shape
// (JSON DB outage, logfmt deploy, plain-text crash loop) and is generated
// deterministically (no Date.now/random) so it stays stable across reloads.
// ---------------------------------------------------------------------------

export interface Sample {
  id: string;
  name: string;
  label: string;
  description: string;
  make: () => string;
}

const BASE = Date.parse("2026-02-01T00:00:00Z");

// JSON-per-line: steady traffic, then a burst of DB timeouts on one service.
function dbOutage(): string {
  const lines: string[] = [];
  for (let i = 0; i < 120; i++) {
    const lvl = i % 17 === 0 ? "warn" : "info";
    lines.push(JSON.stringify({ ts: new Date(BASE + i * 60000).toISOString(), level: lvl, service: i % 2 ? "api" : "worker", msg: lvl === "warn" ? `retry attempt ${i}` : "request handled in 42ms" }));
  }
  for (let i = 0; i < 40; i++) {
    lines.push(JSON.stringify({ ts: new Date(BASE + 60 * 60000 + i * 200).toISOString(), level: "error", service: "api", msg: `db timeout on shard ${i % 8} after 5000ms` }));
  }
  return lines.join("\n");
}

// logfmt: a rolling deploy that starts throwing 502s from the gateway.
function badDeploy(): string {
  const lines: string[] = [];
  for (let i = 0; i < 80; i++) {
    lines.push(`ts=${new Date(BASE + i * 30000).toISOString()} level=info service=gateway msg="proxied 200" upstream=web-${i % 4} latency_ms=${30 + (i % 20)}`);
  }
  lines.push(`ts=${new Date(BASE + 80 * 30000).toISOString()} level=warn service=deployer msg="rolling out v2.4.1"`);
  for (let i = 0; i < 50; i++) {
    const lvl = i % 5 === 0 ? "warn" : "error";
    lines.push(`ts=${new Date(BASE + 81 * 30000 + i * 1000).toISOString()} level=${lvl} service=gateway msg="upstream returned 502" upstream=web-${i % 4} latency_ms=${2000 + i}`);
  }
  return lines.join("\n");
}

// Plain text: a service stuck in a crash/restart loop with stack traces.
function crashLoop(): string {
  const lines: string[] = [];
  for (let i = 0; i < 30; i++) {
    lines.push(`[${new Date(BASE + i * 5000).toISOString()}] INFO  worker processed job ${1000 + i}`);
  }
  for (let i = 0; i < 18; i++) {
    const t = new Date(BASE + 30 * 5000 + i * 4000).toISOString();
    lines.push(`[${t}] ERROR worker uncaught exception: NullPointer at handler.js:${40 + i}`);
    lines.push(`[${t}] FATAL worker exiting with code 1, restart #${i + 1}`);
  }
  return lines.join("\n");
}

export const SAMPLES: Sample[] = [
  { id: "db", name: "db-outage.json", label: "DB outage (JSON)", description: "Steady traffic, then a burst of database timeouts", make: dbOutage },
  { id: "deploy", name: "bad-deploy.log", label: "Bad deploy (logfmt)", description: "A rollout that starts returning 502s at the gateway", make: badDeploy },
  { id: "crash", name: "crash-loop.txt", label: "Crash loop (text)", description: "A worker stuck restarting after an uncaught exception", make: crashLoop },
];
