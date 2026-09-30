import type { Metadata, Viewport } from "next";
import "./globals.css";

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://eshaanm.net";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: "Amaze Ball",
  description: "A maze inside a clear ball. Turn the sphere and roll the steel ball through the maze to the hole.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    // The pre-paint script marks <html> with light or dark before React sees it.
    <html lang="en" suppressHydrationWarning>
      {/* The pre-paint script colours the body too, before React sees it. */}
      <body suppressHydrationWarning>{children}</body>
    </html>
  );
}
