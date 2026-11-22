import type { Metadata } from "next";
import { ReportScreen } from "@/components/screens/report";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  return { title: `Report ${id.slice(0, 16).replace("T", " ")}` };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ReportScreen id={id} />;
}
