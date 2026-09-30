import type { Metadata } from "next";
import AmazeBallLoader from "@/components/amaze-ball/AmazeBallLoader";

export const metadata: Metadata = {
  title: "Amaze Ball",
  description: "A maze inside a clear ball. Turn the sphere and roll the steel ball through the maze to the hole.",
};

export default function Home() {
  return <AmazeBallLoader />;
}
