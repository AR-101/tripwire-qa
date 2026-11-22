import type { Metadata } from "next";
import { PlaybooksScreen } from "@/components/screens/playbooks";

export const metadata: Metadata = { title: "Playbooks" };

export default function Page() {
  return <PlaybooksScreen />;
}
