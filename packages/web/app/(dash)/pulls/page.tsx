import type { Metadata } from "next";
import { PullsScreen } from "@/components/screens/pulls";

export const metadata: Metadata = { title: "Pull requests" };

export default function Page() {
  return <PullsScreen />;
}
