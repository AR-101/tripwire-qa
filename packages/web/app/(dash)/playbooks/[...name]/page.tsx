import type { Metadata } from "next";
import { PlaybookScreen } from "@/components/screens/playbooks";

// One page for agent playbooks (/playbooks/lead) and the Lead's custom ones (/playbooks/custom/chat-widget).
export async function generateMetadata({ params }: { params: Promise<{ name: string[] }> }): Promise<Metadata> {
  const { name } = await params;
  return { title: `Playbook ${name.join("/")}` };
}

export default async function Page({ params }: { params: Promise<{ name: string[] }> }) {
  const { name } = await params;
  return <PlaybookScreen name={name.join("/")} />;
}
