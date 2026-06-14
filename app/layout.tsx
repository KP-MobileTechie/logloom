import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Logloom — drop a log file, see what happened",
  description: "Turn any log file into a timeline, error spikes and grouped errors. 100% in your browser. Nothing uploaded.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
