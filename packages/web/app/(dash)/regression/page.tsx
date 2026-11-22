import type { Metadata } from "next";
import { RegressionScreen } from "@/components/screens/regression";

export const metadata: Metadata = { title: "Regression library" };

export default function Page() {
  return <RegressionScreen />;
}
