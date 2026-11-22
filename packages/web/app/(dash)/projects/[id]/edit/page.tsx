import type { Metadata } from "next";
import { ProjectFormScreen } from "@/components/screens/project-form";

export const metadata: Metadata = { title: "Edit project" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ProjectFormScreen id={id} />;
}
