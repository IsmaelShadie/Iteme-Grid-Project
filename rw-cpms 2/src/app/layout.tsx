import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Iteme Grid | Rwanda EV charging",
  description: "Scan, pay with mobile money, and charge. Iteme Grid charging operations foundation.",
  applicationName: "Iteme Grid",
  manifest: "/manifest.webmanifest",
};
export const viewport: Viewport = { themeColor: "#102A43", width: "device-width", initialScale: 1 };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
