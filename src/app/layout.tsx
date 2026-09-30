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
  themeColor: "#f1efeb",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
