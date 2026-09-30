"use client";

import dynamic from "next/dynamic";

const Cover = dynamic(() => import("@/cover/Cover"), { ssr: false });

export default function CoverLoader() {
  return <Cover />;
}
