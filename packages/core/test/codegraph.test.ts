// CodeGraph as an optional code map: reading a map, what a change reaches, which code serves a page,
// and how the PR plan and the fix prompt use it. The map here is made by hand in CodeGraph's layout,
// so no CodeGraph install is needed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ChangeImpactOutput, CodeMap, fallbackPlan, findCodeMap, fixPrompt, openCodeMap, pagesForChange, parseRoute, planFromImpact,
  postFinding, routeLabel, routeRegex, summarizeFiles, changeMarkdown,
} from "../src/index.ts";
import { codegraphEnv } from "../src/codegraph.ts";
import { changedLines } from "../src/pr/git.ts";
import { execFileSync } from "node:child_process";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: new (f: string) => { exec(s: string): void; prepare(s: string): { run(...a: unknown[]): void }; close(): void } };

type N = [id: string, kind: string, name: string, file: string, line: number, end?: number];
/** A project folder with a .codegraph map in CodeGraph's layout. */
function project(nodes: N[], edges: [source: string, target: string, kind: string][], o: { badLayout?: boolean } = {}) {
  const root = mkdtempSync(join(tmpdir(), "tw-codegraph-"));
  mkdirSync(join(root, ".codegraph"));
  const db = new DatabaseSync(join(root, ".codegraph", "codegraph.db"));
  db.exec(o.badLayout
    ? "CREATE TABLE nodes (id TEXT, label TEXT); CREATE TABLE edges (a TEXT, b TEXT);"
    : `CREATE TABLE nodes (id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, qualified_name TEXT NOT NULL, file_path TEXT NOT NULL, language TEXT NOT NULL, start_line INTEGER NOT NULL, end_line INTEGER NOT NULL, start_column INTEGER NOT NULL, end_column INTEGER NOT NULL, updated_at INTEGER NOT NULL);
       CREATE TABLE edges (id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, target TEXT NOT NULL, kind TEXT NOT NULL, metadata TEXT, line INTEGER, col INTEGER);
       CREATE TABLE files (path TEXT PRIMARY KEY, content_hash TEXT NOT NULL, language TEXT NOT NULL, size INTEGER NOT NULL, modified_at INTEGER NOT NULL, indexed_at INTEGER NOT NULL);`);
  if (!o.badLayout) {
    const n = db.prepare("INSERT INTO nodes VALUES (?, ?, ?, ?, ?, 'typescript', ?, ?, 0, 0, 0)");
    for (const [id, kind, name, file, line, end] of nodes) n.run(id, kind, name, `${file}::${name}`, file, line, end ?? line + 5);
    const e = db.prepare("INSERT INTO edges (source, target, kind) VALUES (?, ?, ?)");
    for (const [s, t, k] of edges) e.run(s, t, k);
    db.prepare("INSERT INTO files VALUES ('src/server.ts', 'x', 'typescript', 1, 0, ?)").run(Date.UTC(2026, 10, 20, 9, 30));
  }
  db.close();
  return root;
}

// A small shop: two pages and an endpoint that share the discount code, one page that does not, and a blog page.
const SHOP: N[] = [
  ["f-server", "file", "server.ts", "src/server.ts", 1, 200],
  ["f-cart", "file", "cart.ts", "src/cart.ts", 1, 80],
  ["r-checkout", "route", "GET /checkout", "src/server.ts", 10],
  ["r-cart", "route", "POST /api/cart/:id", "src/server.ts", 11],
  ["r-about", "route", "GET /about", "src/server.ts", 12],
  ["r-blog", "route", "/blog/[slug]", "app/blog/[slug]/page.tsx", 1],
  ["checkoutPage", "function", "checkoutPage", "src/server.ts", 20],
  ["addToCart", "function", "addToCart", "src/server.ts", 40],
  ["aboutPage", "function", "aboutPage", "src/server.ts", 60],
  ["Cart", "class", "Cart", "src/cart.ts", 5, 60],
  ["applyDiscount", "method", "applyDiscount", "src/cart.ts", 30],
  ["BlogPage", "component", "BlogPage", "app/blog/[slug]/page.tsx", 3],
];
const SHOP_EDGES: [string, string, string][] = [
  ["r-checkout", "checkoutPage", "references"], ["r-cart", "addToCart", "references"], ["r-about", "aboutPage", "references"], ["r-blog", "BlogPage", "references"],
  ["checkoutPage", "Cart", "instantiates"], ["addToCart", "applyDiscount", "calls"], ["Cart", "applyDiscount", "contains"],
  ["f-server", "checkoutPage", "contains"], ["f-cart", "Cart", "contains"], ["f-server", "f-cart", "imports"],
];

test("codegraph: route names and patterns", () => {
  assert.deepEqual(parseRoute("GET /checkout"), { method: "GET", path: "/checkout" });
  assert.deepEqual(parseRoute("/blog/[slug]"), { method: undefined, path: "/blog/[slug]" });
  assert.deepEqual(parseRoute("ANY /api/x"), { method: undefined, path: "/api/x" });
  assert.deepEqual(parseRoute("users/<int:id>/"), { method: undefined, path: "/users/<int:id>/" });
  const ok = (pattern: string, yes: string[], no: string[]) => {
    const re = routeRegex(pattern)!;
    for (const y of yes) assert.ok(re.test(y), `${pattern} should match ${y}`);
    for (const n of no) assert.ok(!re.test(n), `${pattern} should not match ${n}`);
  };
  ok("/checkout", ["/checkout", "/checkout/"], ["/checkout/pay", "/"]);
  ok("/api/cart/:id", ["/api/cart/7"], ["/api/cart", "/api/cart/7/x"]);
  ok("/blog/[slug]", ["/blog/hello"], ["/blog"]);
  ok("/docs/[...rest]", ["/docs/a/b"], ["/docs"]);
  ok("/shop/[[...rest]]", ["/shop", "/shop/a/b"], ["/shopping"]);
  ok("/users/{id}/orders", ["/users/3/orders"], ["/users/orders"]);
  ok("/users/<int:id>/", ["/users/3/", "/users/3"], ["/users/"]);
  ok("/(marketing)/pricing", ["/pricing"], ["/marketing/pricing"]);
  ok("^users/(?P<id>\\d+)/$", ["/users/12/"], ["/users/ab/"]);
  ok("/a.b", ["/a.b"], ["/axb"]);
  assert.equal(routeLabel({ method: "GET", path: "/checkout" }), "/checkout");
  assert.equal(routeLabel({ method: "GET", path: "/api/x" }), "GET /api/x");
  assert.equal(routeLabel({ method: "POST", path: "/cart" }), "POST /cart");
});

test("codegraph: a change reaches the pages whose code calls it, through methods and classes, and no others", () => {
  const root = project(SHOP, SHOP_EDGES);
  assert.equal(findCodeMap(join(root, "src", "deep"))?.root, root);
  const map = new CodeMap(findCodeMap(root)!);
  try {
    const r = map.reach([join(root, "src", "cart.ts"), join(root, "src", "gone.ts")]);
    assert.deepEqual(r.routes.map((x) => x.route.name).sort(), ["GET /checkout", "POST /api/cart/:id"]);
    const checkout = r.routes.find((x) => x.route.path === "/checkout")!;
    // Cart is in the changed file itself, so the trail ends there.
    assert.deepEqual(checkout.via, ["checkoutPage", "Cart"]);
    assert.deepEqual(r.routes.find((x) => x.route.path === "/api/cart/:id")!.via, ["addToCart", "applyDiscount"]);
    assert.equal(checkout.from, "src/cart.ts");
    assert.deepEqual(r.notInMap, [join(root, "src", "gone.ts")]);
    assert.equal(r.truncated, false);
    // The file's imports are not followed: importing cart.ts does not make /about depend on it.
    assert.ok(!r.routes.some((x) => x.route.path === "/about"));
    // A changed page file reaches its own route directly.
    const blog = map.reach([join(root, "app", "blog", "[slug]", "page.tsx")]);
    assert.deepEqual(blog.routes.map((x) => [x.route.path, x.via.length]), [["/blog/[slug]", 0]]);
    // A path outside the map's folder is not in it.
    assert.deepEqual(map.reach([join(tmpdir(), "elsewhere.ts")]).notInMap.length, 1);
    assert.equal(map.updatedAt()?.toISOString(), "2026-11-20T09:30:00.000Z");
  } finally { map.close(); }
});

test("codegraph: with changed lines, only the symbols that touch them start the search", async () => {
  const root = project(SHOP, SHOP_EDGES);
  const map = new CodeMap(findCodeMap(root)!);
  try {
    const at = (lines: [number, number][]) => map.reach([{ path: join(root, "src", "server.ts"), lines }]).routes.map((x) => x.route.path).sort();
    assert.deepEqual(at([[61, 62]]), ["/about"]);
    assert.deepEqual(at([[21, 21], [41, 41]]), ["/api/cart/:id", "/checkout"]);
    // Lines that touch no symbol (an import at the top) count as the whole file changing.
    assert.deepEqual(at([[1, 1]]), ["/about", "/api/cart/:id", "/checkout"]);
  } finally { map.close(); }

  // The ranges come from git, head side; a deletion counts the two lines around the gap.
  const repo = mkdtempSync(join(tmpdir(), "tw-lines-"));
  const g = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe" });
  g("init", "-q", "-b", "main");
  writeFileSync(join(repo, "a.ts"), ["one", "two", "three", "four", "five", "six"].join("\n") + "\n");
  g("add", "."); g("commit", "-qm", "base");
  g("checkout", "-qb", "head");
  writeFileSync(join(repo, "a.ts"), ["one", "TWO", "three", "five", "six", "seven", "eight"].join("\n") + "\n");
  writeFileSync(join(repo, "b.ts"), "new\n");
  g("add", "."); g("commit", "-qm", "head");
  const lines = await changedLines(repo, "main", "head", ["a.ts", "b.ts"]);
  assert.deepEqual(lines.get("a.ts"), [[2, 2], [3, 4], [6, 7]]);
  assert.deepEqual(lines.get("b.ts"), [[1, 1]]);
});

test("codegraph: the code that serves a page address", () => {
  const root = project(SHOP, SHOP_EDGES);
  const { map } = openCodeMap(root);
  try {
    const [hit] = map!.serving("http://127.0.0.1:4100/checkout?step=2#pay");
    assert.equal(hit.route.file, "src/server.ts");
    assert.deepEqual(hit.handlers.map((h) => [h.name, h.file, h.line]), [["checkoutPage", "src/server.ts", 20]]);
    assert.equal(map!.serving("/blog/my-first-post")[0].route.path, "/blog/[slug]");
    assert.equal(map!.serving("/nowhere").length, 0);
    assert.equal(map!.serving("/api/cart/9", "GET").length, 0);
    assert.equal(map!.serving("/api/cart/9", "post").length, 1);
  } finally { map!.close(); }
});

test("codegraph: a map in an unknown layout is refused with the reason, and no map is said plainly", () => {
  const bad = openCodeMap(project([], [], { badLayout: true }));
  assert.equal(bad.map, undefined);
  assert.match(bad.why!, /layout Tripwire does not know .*nodes\.kind/);
  const none = openCodeMap(mkdtempSync(join(tmpdir(), "tw-nomap-")));
  assert.match(none.why!, /no CodeGraph map/);
});

test("codegraph: the command runs with no keys, no usage reporting and no update check", () => {
  process.env.ANTHROPIC_API_KEY ??= "sk-test-not-real";
  const env = codegraphEnv();
  assert.equal(env.CODEGRAPH_TELEMETRY, "0");
  assert.equal(env.DO_NOT_TRACK, "1");
  assert.equal(env.CODEGRAPH_NO_UPDATE_CHECK, "1");
  assert.equal(env.CODEGRAPH_NO_WATCH, "1");
  assert.equal(env.CODEGRAPH_NO_DOWNLOAD, "1");
  assert.equal(env.ANTHROPIC_API_KEY, undefined);
});

const ctx = { url: "http://127.0.0.1:4100", criticalFlows: ["Book a court and pay"], cases: [], knownTypes: ["smoke", "functional", "api", "end-to-end", "regression", "reviewer", "recon"] };
const refs = { base: "main", head: "discount", baseSha: "a".repeat(40), headSha: "b".repeat(40), mergeBase: "a".repeat(40), headTitle: "New discount rule" };

test("codegraph: a PR plan gets every page the change reaches, added in code when Change Impact leaves one out", () => {
  const root = project(SHOP, SHOP_EDGES);
  const s = summarizeFiles(refs, [{ path: "src/cart.ts", status: "modified", additions: 4, deletions: 1, binary: false }]);
  s.codeMap = pagesForChange(root, ["src/cart.ts"], { refresh: false });
  assert.equal(s.codeMap?.engine, "CodeGraph");
  assert.deepEqual(s.codeMap?.routes.map(routeLabel).sort(), ["/checkout", "POST /api/cart/:id"]);
  assert.equal(s.codeMap?.routes.find((r) => r.path === "/checkout")?.file, "src/server.ts");
  assert.ok(s.codeMap?.notes.some((n) => n.includes("Map last updated 2026-11-20 09:30")));

  const impact = ChangeImpactOutput.parse({
    risk: "High", riskReason: "Discount maths changed.",
    recommendedPlan: [{ agent: "functional", scope: ["/checkout with a discount code"], successCriteria: "the total is right" }],
  });
  const plan = planFromImpact(s, impact, ctx);
  const functional = plan.agents.find((a) => a.type === "functional")!;
  assert.deepEqual(functional.scope, ["/checkout with a discount code"]);
  const api = plan.agents.find((a) => a.type === "api")!;
  assert.deepEqual(api.scope, ["POST /api/cart/:id on http://127.0.0.1:4100"]);
  assert.match(api.why, /reached through addToCart, applyDiscount/);
  assert.ok(plan.allowedTypes.includes("api"));
  assert.ok(plan.notes.some((n) => /traced the change to 2 pages or endpoints; 1 that no agent had in scope was added: POST \/api\/cart\/:id/.test(n)));

  // When Change Impact fails, the fallback plan still tests the traced pages.
  const fb = fallbackPlan(s, ctx, "model failed");
  assert.ok(fb.agents.find((a) => a.type === "functional")!.scope.some((x) => x.startsWith("/checkout (http://127.0.0.1:4100/checkout)")));
  assert.ok(fb.agents.some((a) => a.type === "api"));

  const md = changeMarkdown({ summary: s, plan, impact, status: "planned" });
  assert.match(md, /## Pages the change reaches \(CodeGraph\)/);
  assert.match(md, /\| \/checkout \| src\/server\.ts:10 \| checkoutPage ← Cart \|/);
  assert.match(md, /\| POST \/api\/cart\/:id \| src\/server\.ts:11 \| addToCart ← applyDiscount \|/);

  // No map, no change: the plan is what it always was.
  const plain = summarizeFiles(refs, s.files);
  assert.equal(pagesForChange(mkdtempSync(join(tmpdir(), "tw-nomap-")), ["src/cart.ts"]), undefined);
  assert.deepEqual(planFromImpact(plain, impact, ctx).agents.map((a) => a.type), ["smoke", "functional"]);
});

test("codegraph: the fix prompt names the code that serves each bug's page", () => {
  const root = project(SHOP, SHOP_EDGES);
  const dir = join(root, "tripwire-runs", "run");
  mkdirSync(join(dir, "evidence"), { recursive: true });
  writeFileSync(join(dir, "run.json"), JSON.stringify({ id: "run", target: "http://127.0.0.1:4100", project: "Shop", kind: "check" }));
  writeFileSync(join(dir, "evidence", "a.png"), "png");
  const bug = (page: string, title: string) => postFinding(dir, {
    agent: "functional-1", type: "bug", title, page, severity: "Medium", priority: "P2",
    stepsToReproduce: [`Open ${page}`], expected: "it works", actual: "it does not", evidence: [{ kind: "screenshot", path: "evidence/a.png" }],
  });
  bug("http://127.0.0.1:4100/checkout", "Discount is applied twice");
  bug("/contact", "Contact form does nothing");
  const fp = fixPrompt(dir).prompt;
  assert.match(fp, /Where this project's CodeGraph map knew which code serves a page/);
  assert.match(fp, /Code that serves this page \(from the CodeGraph map of this project, check it\): `src\/server\.ts:10` \(\/checkout\), handled by `checkoutPage` at `src\/server\.ts:20`/);
  assert.equal(fp.match(/Code that serves this page/g)?.length, 1);
  assert.doesNotMatch(fixPrompt(dir, { codeMap: false }).prompt, /CodeGraph/);
});

// The shape a real CodeGraph 1.6.2 map of a Next.js app has: every page's handler is called `Page`, so a
// route can point at another page's `Page`, and links between pages are "navigates" edges.
test("codegraph: Next.js pages that share the name Page, and links between pages", () => {
  const root = project([
    ["r-runs", "route", "/runs", "app/(dash)/runs/page.tsx", 1, 1],
    ["r-run", "route", "/runs/:id", "app/(dash)/runs/[id]/page.tsx", 1, 1],
    ["r-bug", "route", "/runs/:id/bugs/:fid", "app/(dash)/runs/[id]/bugs/[fid]/page.tsx", 1, 1],
    ["r-new", "route", "/runs/new", "app/(dash)/runs/new/page.tsx", 1, 1],
    ["r-docs", "route", "/docs/:name*", "app/docs/[...name]/page.tsx", 1, 1],
    ["p-runs", "function", "Page", "app/(dash)/runs/page.tsx", 4, 8],
    ["p-run", "function", "Page", "app/(dash)/runs/[id]/page.tsx", 4, 8],
    ["p-bug", "function", "Page", "app/(dash)/runs/[id]/bugs/[fid]/page.tsx", 9, 14],
    ["p-new", "function", "Page", "app/(dash)/runs/new/page.tsx", 4, 8],
    ["BugScreen", "function", "BugScreen", "components/bug.tsx", 3, 40],
    ["RunScreen", "function", "RunScreen", "components/run.tsx", 3, 40],
  ], [
    ["r-runs", "p-bug", "calls"], ["r-run", "p-bug", "calls"], // mixed up by name
    ["r-bug", "p-bug", "calls"], ["r-new", "p-new", "calls"],
    ["p-bug", "BugScreen", "calls"], ["p-run", "RunScreen", "calls"],
    ["BugScreen", "r-runs", "navigates"], ["RunScreen", "r-runs", "navigates"], // a "back to runs" link
  ]);
  const map = new CodeMap(findCodeMap(root)!);
  try {
    const paths = (files: string[]) => map.reach(files).routes.map((r) => r.route.path).sort();
    // The bug screen serves the bug page only: not /runs or /runs/:id through the mixed-up links.
    assert.deepEqual(paths(["components/bug.tsx"]), ["/runs/:id/bugs/:fid"]);
    // A page file with no correct link from its route still reaches its own route.
    assert.deepEqual(paths(["app/(dash)/runs/page.tsx"]), ["/runs"]);
    assert.deepEqual(paths(["components/run.tsx"]), ["/runs/:id"]);
    // A page that is linked to does not make the pages that link to it changed.
    assert.ok(!paths(["app/(dash)/runs/page.tsx"]).includes("/runs/:id/bugs/:fid"));
    // Serving: an exact page wins over a pattern, and a mixed-up handler is not named.
    const s = map.serving("/runs/new");
    assert.deepEqual(s.map((h) => h.route.path), ["/runs/new"]);
    assert.deepEqual(s[0].handlers.map((n) => n.file), ["app/(dash)/runs/new/page.tsx"]);
    const runs = map.serving("http://127.0.0.1:4700/runs?x=1");
    assert.equal(runs[0].route.file, "app/(dash)/runs/page.tsx");
    assert.deepEqual(runs[0].handlers, []);
    assert.equal(map.serving("/docs/a/b")[0].route.path, "/docs/:name*");
  } finally { map.close(); }
});
