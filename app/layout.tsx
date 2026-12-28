import "@fontsource-variable/inter";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import type { Metadata } from "next";
import "./terminal.css";
import "./workspace.css";
import "./invest.css";
import "./equity.css";
export const metadata: Metadata = {
  title: "Meridian | Trading Terminal",
  description: "Indian equities research and paper trading workspace",
};
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
