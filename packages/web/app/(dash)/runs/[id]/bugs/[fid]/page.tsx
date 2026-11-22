import type { Metadata } from "next";
import { BugScreen } from "@/components/screens/bug";

export async function generateMetadata({ params }: { params: Promise<{ id: string; fid: string }> }): Promise<Metadata> {
  const { fid } = await params;
  return { title: fid };
}

export default async function Page({ params }: { params: Promise<{ id: string; fid: string }> }) {
  const { id, fid } = await params;
  return <BugScreen id={id} fid={fid} />;
}
