import type { Metadata } from "next";
import CoverLoader from "@/cover/CoverLoader";

/** The stage the project cover is rendered from (scripts/render-cover.mjs). Not a page for visitors. */
export const metadata: Metadata = {
  title: "Amaze Ball cover stage",
  robots: { index: false, follow: false },
};

export default function CoverPage() {
  return <CoverLoader />;
}
