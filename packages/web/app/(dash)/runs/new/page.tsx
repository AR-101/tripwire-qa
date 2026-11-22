import type { Metadata } from "next";
import { NewRunScreen } from "@/components/screens/new-run";

export const metadata: Metadata = { title: "New run" };

export default async function Page({ searchParams }: { searchParams: Promise<{ project?: string; kind?: string }> }) {
  const { project, kind } = await searchParams;
  return <NewRunScreen projectId={typeof project === "string" ? project : undefined} kind={typeof kind === "string" ? kind : undefined} />;
}
