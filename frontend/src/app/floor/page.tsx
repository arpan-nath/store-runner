import type { Metadata } from "next";
import { FloorView } from "@/components/FloorView";

export const metadata: Metadata = { title: "Plancher" };

export default function FloorPage() {
  return <FloorView />;
}
