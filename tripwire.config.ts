// Tripwire project config. Both modes read this file.
// Only the targets listed here can ever be opened or called.
export default {
  name: "Courtside (demo)",
  targets: [
    { url: "http://127.0.0.1:4100", env: "staging" },
    // Branch and PR runs build the head and the base side by side on these two ports.
    { url: "http://127.0.0.1:4110", env: "preview" },
    { url: "http://127.0.0.1:4111", env: "preview" },
    // The owner's own portfolio, served locally for a trial run (added on their say-so).
    { url: "http://127.0.0.1:5188", env: "staging" },
  ],
  // {port} is filled in with the port the app runs on (local.port, or a PR build's port).
  local: { start: "node demo-target/server.js", port: 4100, seed: `node -e "fetch('http://127.0.0.1:{port}/api/__reset',{method:'POST'}).then(r=>process.exit(r.ok?0:1))"`, prPorts: [4110, 4111] },
  // Test accounts only. Never real users. In your own project use "env:TRIPWIRE_TEST_ACCOUNTS".
  testAccounts: [
    { role: "Test User A", email: "usera@courtside.test", password: "Courtside#A1" },
    { role: "Test User B", email: "userb@courtside.test", password: "Courtside#B2" },
  ],
  criticalFlows: ["sign up", "log in", "book a court and pay", "cancel a slot and get refunded", "view my bookings"],
  budgetUsd: 2,
  rateLimitPerSecond: 5,
  // The user crowd (`pnpm tripwire crowd`): simulated users chase this goal. Tripwire checks each
  // milestone against the page address itself, so "reached" is never just a user's word.
  crowd: {
    users: 8,
    goals: [{
      name: "book a court and pay", start: "/",
      milestones: [
        { name: "Opened a court", url: "^/courts/\\d+" },
        { name: "Reached checkout", url: "^/checkout" },
        { name: "Booking made", url: "^/bookings/\\d+" },
      ],
    }],
  },
  // The challenge round: "serious" (default) puts every Critical and High bug through a Skeptic,
  // a Defender and a Reviewer before it counts. "all" does it for every bug, "off" for none.
  // challenge: "serious",
  // Models are picked from whichever provider has a key in .env (or Ollama when none does).
  // Pin them here when you want to: models: { lead: "anthropic:claude-opus-5-5", cheap: "ollama:qwen3:8b" },
  // Bugs to Jira: one issue per confirmed bug, screenshots attached, never filed twice.
  // JIRA_SITE, JIRA_EMAIL and JIRA_API_TOKEN go in .env. `pnpm demo:jira-lab` runs a stand-in
  // Jira on this computer, so you can try it with nothing leaving the PC.
  jira: {
    project: "QA",
    // issueType: "Bug",
    // labels: ["tripwire"],
    // priorities: { Critical: "Highest", High: "High", Medium: "Medium", Low: "Low" },
    // maxAttachmentMb: 10,
  },
  // MCP servers take tickets and run summaries only. Testing agents never get them.
  // Secrets are written "env:NAME" and read from .env. Fields: {{title}} {{body}} {{severity}}
  // {{priority}} {{page}} {{marker}} {{runId}} {{findingId}}; for notify {{summary}} {{verdict}}
  // {{runId}} {{project}} {{bugCount}} {{reportPath}}. `pnpm tripwire mcp tools NAME` suggests a mapping.
  mcp: {
    servers: {
      // A stand-in tracker on this computer (scripts/mcp-lab-tracker.mjs), to try the MCP path.
      lab: {
        command: "node",
        args: ["scripts/mcp-lab-tracker.mjs"],
        tickets: {
          create: { tool: "create_issue", args: { title: "{{title}}", description: "{{body}}", labels: ["tripwire"] } },
          search: { tool: "search_issues", args: { query: "{{marker}}" } },
        },
        notify: { tool: "post_message", args: { channel: "#qa", text: "{{summary}}" } /* , onFinish: true */ },
      },
      // A hosted tracker over HTTP:
      // tracker: {
      //   url: "https://mcp.example.com/mcp",
      //   headers: { Authorization: "env:TRACKER_TOKEN" },
      //   tickets: { create: { tool: "create_issue", args: { title: "{{title}}", description: "{{body}}", teamId: "..." } } },
      // },
    },
  },
  // REA (reverse engineering tools) for the Recon agent in App mode. On by default.
  // rea: false,
};
