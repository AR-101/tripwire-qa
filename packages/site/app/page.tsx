import { PageShell } from "~/components/page-shell";
import { TopBar } from "~/components/top-bar";
import { Closing, Cost, Evidence, Footer, Hero, HowItWorks, Modes, PullRequests, QuickStart, Safety, Team } from "~/components/sections";

export default function Page() {
  return (
    <PageShell>
      <TopBar />
      <main>
        <Hero />
        <HowItWorks />
        <Evidence />
        <Team />
        <PullRequests />
        <Safety />
        <Cost />
        <Modes />
        <QuickStart />
        <Closing />
      </main>
      <Footer />
    </PageShell>
  );
}
