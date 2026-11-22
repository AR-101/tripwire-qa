// PR lab: a throwaway git repository of the Courtside demo with two pull request branches,
// to try Tripwire's branch and PR runs without touching a real repository.
//
//   pnpm demo:pr-lab              build .tripwire/pr-lab (main + two PR branches)
//   pnpm demo:pr-lab --github     also start a stand-in GitHub API on 127.0.0.1:4790 with PRs #1 and #2
//
// PR 1 "Tidy booking creation" refactors how a booking's total is added up (and quietly breaks it).
// PR 2 "Refresh buttons and cards" changes style.css only.
// The answer key and the bug checker never go into the lab. Commits use a lab identity.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "demo-target");
const lab = join(root, ".tripwire", "pr-lab");
const app = join(lab, "demo-target");
const LEAVE_OUT = new Set(["ANSWERS.md", "README.md", "scripts"]);
const REPOSITORY = "tripwire-lab/courtside";
const TOKEN = "lab-token";
const GITHUB_PORT = 4790;

const git = (...args) => execFileSync("git", ["-c", "user.name=Tripwire Lab", "-c", "user.email=lab@tripwire.invalid", "-c", "core.autocrlf=false", ...args], { cwd: lab, encoding: "utf8" }).trim();
const edit = (file, from, to) => {
  const p = join(app, file);
  const s = readFileSync(p, "utf8");
  if (!s.includes(from)) throw new Error(`pr-lab: ${file} no longer has the text this lab edits. Update scripts/pr-lab.mjs.`);
  writeFileSync(p, s.replace(from, to));
};

// 1. A fresh repository with the demo app at demo-target/, same layout as this repo,
//    so local.start ("node demo-target/server.js") works in every branch.
if (existsSync(lab)) rmSync(lab, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
mkdirSync(app, { recursive: true });
cpSync(src, app, { recursive: true, filter: (from) => !LEAVE_OUT.has(from.slice(src.length + 1).split(/[\\/]/)[0]) });
const pkg = JSON.parse(readFileSync(join(app, "package.json"), "utf8"));
delete pkg.scripts?.["verify-bugs"];
writeFileSync(join(app, "package.json"), JSON.stringify(pkg, null, 2) + "\n");
writeFileSync(join(lab, "README.md"), "# Courtside (PR lab)\n\nA throwaway copy of the Tripwire demo app for trying branch and PR runs. Made by `pnpm demo:pr-lab`; safe to delete.\n");
git("init", "-q", "-b", "main");
git("add", "-A");
git("commit", "-q", "-m", "Courtside demo");

// 2. PR 1: a tidy-up of booking creation that adds the slots up without a starting value.
git("checkout", "-q", "-b", "tidy-booking-creation");
edit("server.js", "function createBooking(userId, courtId, date, hours, last4) {",
  "const sumPrices = (slots) => slots.reduce((sum, slot) => sum + slot.price);\n\nfunction createBooking(userId, courtId, date, hours, last4) {");
edit("server.js", "    total: slots.reduce((s, x) => s + x.price, 0),", "    total: sumPrices(slots),");
git("commit", "-q", "-am", "Tidy booking creation", "-m", "Pull the slot total into a small helper so createBooking reads in one line.");

// 3. PR 2: styling only.
git("checkout", "-q", "main");
git("checkout", "-q", "-b", "refresh-buttons-and-cards");
edit("public/style.css", "border: 0; border-radius: 10px; padding: 12px 20px;", "border: 0; border-radius: 999px; padding: 12px 22px; transition: background .15s, transform .15s;");
edit("public/style.css", ".btn:hover { background: var(--green-dark); }", ".btn:hover { background: var(--green-dark); transform: translateY(-1px); }");
edit("public/style.css", ".card { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 18px; }",
  ".card { background: var(--card); border: 1px solid var(--line); border-radius: 16px; padding: 18px; box-shadow: 0 1px 2px rgba(0,0,0,.04), 0 10px 24px -14px rgba(0,0,0,.18); }");
git("commit", "-q", "-am", "Refresh buttons and cards", "-m", "Pill buttons with a small lift on hover, softer card shadows.");
git("checkout", "-q", "main");

const sha = (ref) => git("rev-parse", ref);
const pulls = [
  { number: 1, head: "tidy-booking-creation", title: "Tidy booking creation", body: "Pull the slot total into a small helper so createBooking reads in one line. No behaviour change." },
  { number: 2, head: "refresh-buttons-and-cards", title: "Refresh buttons and cards", body: "Pill buttons with a small lift on hover, softer card shadows. CSS only." },
];
console.log(`PR lab ready at ${lab}`);
for (const p of pulls) console.log(`  PR #${p.number}  ${p.head.padEnd(26)} ${sha(p.head).slice(0, 7)}  ${p.title}`);
console.log(`
Try it (Claude Code mode):  pnpm -s tripwire pr prepare --repo .tripwire/pr-lab --base main --head tidy-booking-creation
Or App mode:                 pnpm tripwire pr --repo .tripwire/pr-lab --base main --head refresh-buttons-and-cards`);

// 4. Optional: a stand-in GitHub API with both PRs, so --post and `pr <number>` work offline.
if (process.argv.includes("--github")) {
  const { startFakeGitHub } = await import("../packages/github/src/fake.ts");
  const repo = { full_name: REPOSITORY };
  const seed = { pulls: Object.fromEntries(pulls.map((p) => [String(p.number), {
    number: p.number, title: p.title, body: p.body, state: "open", draft: false,
    html_url: `https://github.com/${REPOSITORY}/pull/${p.number}`, user: { login: "lab-dev" },
    base: { ref: "main", sha: sha("main"), repo }, head: { ref: p.head, sha: sha(p.head), repo },
  }])) };
  const logFile = join(root, ".tripwire", "fake-github.jsonl");
  const gh = await startFakeGitHub({ port: GITHUB_PORT, token: TOKEN, seed, logFile });
  console.log(`
Stand-in GitHub API on ${gh.url} (repository ${REPOSITORY}, token ${TOKEN}). Every request is logged to ${logFile}.
In another terminal:
  $env:GITHUB_API_URL="${gh.url}"; $env:GITHUB_TOKEN="${TOKEN}"
  pnpm -s tripwire pr prepare 1 --repo .tripwire/pr-lab --repository ${REPOSITORY}
See what was posted: ${gh.url}/__state   Ctrl+C stops it.`);
}
