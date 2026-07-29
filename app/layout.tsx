import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "OTIS Console",
  description: "Evidence-first AI operator workspace",
  other: {
    "codex-preview": "development",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
