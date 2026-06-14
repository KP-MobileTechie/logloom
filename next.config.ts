import type { NextConfig } from "next";

// Static export: Logloom is 100% client-side. Nothing is uploaded; there is no
// server. The whole app ships as static files.
const config: NextConfig = { output: "export" };

export default config;
