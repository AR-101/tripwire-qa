import type { Metadata } from "next";
import { LiveRunScreen } from "@/components/screens/live-run";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  return { title: `Run ${id.slice(0, 16).replace("T", " ")}` };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <LiveRunScreen id={id} />;
}
