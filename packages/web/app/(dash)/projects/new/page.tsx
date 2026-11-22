import type { Metadata } from "next";
import { ProjectFormScreen } from "@/components/screens/project-form";

export const metadata: Metadata = { title: "Add a project" };

export default function Page() {
  return <ProjectFormScreen />;
}
