// A tiny issue tracker that speaks MCP over stdio, for trying Tripwire's MCP tickets and notify
// without any account. Tools: create_issue, search_issues, post_message. State is a JSON file
// (.tripwire/mcp-lab-tracker.json, or MCP_LAB_TRACKER_STATE). Tripwire starts it itself from
// tripwire.config.ts:
//   mcp: { servers: { tracker: { command: "node", args: ["scripts/mcp-lab-tracker.mjs"],
//     tickets: { create: { tool: "create_issue", args: { title: "{{title}}", description: "{{body}}" } },
//                search: { tool: "search_issues", args: { query: "{{marker}}" } } },
//     notify: { tool: "post_message", args: { channel: "#qa", text: "{{summary}}" } } } } }
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
// The SDK and zod are dependencies of @tripwire/core, so resolve them from there.
const req = createRequire(join(root, "packages", "core", "package.json"));
const { McpServer } = req("@modelcontextprotocol/sdk/server/mcp.js");
const { StdioServerTransport } = req("@modelcontextprotocol/sdk/server/stdio.js");
const { z } = req("zod");

const file = process.env.MCP_LAB_TRACKER_STATE ?? join(root, ".tripwire", "mcp-lab-tracker.json");
const load = () => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { issues: [], messages: [] });
const save = (s) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, JSON.stringify(s, null, 2)); };
const text = (t, structured) => ({ content: [{ type: "text", text: t }], ...(structured ? { structuredContent: structured } : {}) });

const server = new McpServer({ name: "tripwire-lab-tracker", version: "1.0.0" });
server.registerTool("create_issue", {
  description: "File a new issue in the lab tracker.",
  inputSchema: { title: z.string().min(1).max(200), description: z.string().default(""), labels: z.array(z.string()).optional() },
}, async ({ title, description, labels }) => {
  const s = load();
  const issue = { key: `LAB-${s.issues.length + 1}`, title, description, labels: labels ?? [], created: new Date().toISOString() };
  s.issues.push(issue);
  save(s);
  return text(`Created ${issue.key}: ${title}`, { key: issue.key, title });
});
server.registerTool("search_issues", {
  description: "Find issues whose title or description contains the query.",
  inputSchema: { query: z.string().min(1) },
}, async ({ query }) => {
  const hits = load().issues.filter((i) => i.title.includes(query) || i.description.includes(query));
  if (!hits.length) return text("No issues match.", { issues: [] });
  return text(hits.map((i) => `${i.key} | ${i.title} | matched in ${i.description.includes(query) ? "description" : "title"}: ${query}`).join("\n"), { issues: hits.map((i) => ({ key: i.key, title: i.title })) });
});
server.registerTool("post_message", {
  description: "Post a message to a lab chat channel.",
  inputSchema: { channel: z.string().min(1), text: z.string().min(1) },
}, async ({ channel, text: body }) => {
  const s = load();
  s.messages.push({ channel, text: body, at: new Date().toISOString() });
  save(s);
  return text(`Posted to ${channel} (${body.length} characters).`);
});
await server.connect(new StdioServerTransport());
