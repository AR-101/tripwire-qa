import type { Metadata } from "next";
import { RunsScreen } from "@/components/screens/runs";

export const metadata: Metadata = { title: "Runs" };

export default function Page() {
  return <RunsScreen />;
}
