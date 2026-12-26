import type { Metadata } from "next";
import { RunnerView } from "@/components/RunnerView";

export const metadata: Metadata = { title: "Runner" };

export default function RunnerPage() {
  return <RunnerView />;
}
