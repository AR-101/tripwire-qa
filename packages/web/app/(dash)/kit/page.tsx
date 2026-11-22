import type { Metadata } from "next";
import { KitScreen } from "@/components/screens/kit";

export const metadata: Metadata = { title: "UI kit" };

export default function Page() {
  return <KitScreen />;
}
