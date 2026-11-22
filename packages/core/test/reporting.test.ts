// Reports: the zip writer, bug files rendered from the board, clip windows, PDF link rewriting,
// HTML escaping and the handoff pack. No browser, no ffmpeg, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, inflateRawSync } from "node:zlib";
import { writeZip, safeZipName } from "../src/zip.ts";
import { postFinding } from "../src/board.ts";
import { FOOTER, cleanEnvironment, parseGuideText, readFixGuides, reproducedText, saveFixGuides, writeBugFiles } from "../src/bugfile.ts";
import { CLIP, chooseSession, clipWindow } from "../src/clips.ts";
import { REL_BASE, countPages, relativizePdfLinks } from "../src/pdf.ts";
import { md, reportHtml } from "../src/report.ts";
import { buildHandoffPack, packContents, packName } from "../src/pack.ts";

/** A minimal ZIP reader (central directory + local headers), enough to check what writeZip wrote. */
function readZip(buf: Buffer) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0; i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  assert.ok(eocd >= 0, "end of central directory found");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = new Map<string, { method: number; crc: number; data: Buffer; utf8: boolean }>();
  for (let n = 0; n < count; n++) {
    assert.equal(buf.readUInt32LE(p), 0x02014b50, "central header");
    const flags = buf.readUInt16LE(p + 8), method = buf.readUInt16LE(p + 10), crc = buf.readUInt32LE(p + 16);
    const size = buf.readUInt32LE(p + 20), nameLen = buf.readUInt16LE(p + 28), extra = buf.readUInt16LE(p + 30), comment = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    assert.equal(buf.readUInt32LE(local), 0x04034b50, "local header");
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + size);
    out.set(name, { method, crc, data: method === 8 ? inflateRawSync(raw) : Buffer.from(raw), utf8: (flags & 0x800) !== 0 });
    p += 46 + nameLen + extra + comment;
  }
  return out;
}

function runFolder() {
  const dir = mkdtempSync(join(tmpdir(), "tripwire-report-"));
  mkdirSync(join(dir, "evidence"), { recursive: true });
  writeFileSync(join(dir, "run.json"), JSON.stringify({ id: "2026-11-21T00-00-00", project: "Courtside Demo", kind: "full", status: "finished", verdict: "Not ready", target: "http://localhost:4100" }));
  return dir;
}

test("zip: entries round-trip, media is stored, text is deflated, names stay inside the archive", () => {
  const dir = mkdtempSync(join(tmpdir(), "tripwire-zip-"));
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(3000, 7)]);
  writeFileSync(join(dir, "shot.png"), png);
  const text = `${"Tripwire ".repeat(400)}café ✓`;
  const out = join(dir, "t.zip");
  const r = writeZip(out, [
    { name: "pack/report.md", data: text },
    { name: "pack/evidence/shot.png", file: join(dir, "shot.png") },
    { name: "pack/empty.txt", data: "" },
  ]);
  assert.equal(r.files, 3);
  const z = readZip(readFileSync(out));
  const md1 = z.get("pack/report.md")!;
  assert.equal(md1.method, 8, "text is deflated");
  assert.equal(md1.data.toString("utf8"), text);
  assert.equal(md1.crc, crc32(Buffer.from(text)));
  assert.ok(md1.utf8, "UTF-8 name flag set");
  const shot = z.get("pack/evidence/shot.png")!;
  assert.equal(shot.method, 0, "images are stored as they are");
  assert.ok(shot.data.equals(png));
  assert.equal(z.get("pack/empty.txt")!.data.length, 0);
  assert.equal(safeZipName("pack\\bugs\\F-001.md"), "pack/bugs/F-001.md");
  for (const bad of ["../x", "a/../../x", "C:/x", "a//b", ""]) assert.throws(() => safeZipName(bad), /Unsafe name/, bad);
  assert.throws(() => writeZip(join(dir, "bad.zip"), [{ name: "../escape.txt", data: "x" }]), /Unsafe name/);
  assert.ok(!existsSync(join(dir, "bad.zip")), "a failed write leaves no zip behind");
});

test("bug files: small helpers read environments, reproduction counts and guide text", () => {
  assert.equal(cleanEnvironment("staging, chromium, 1440x900", "staging http://localhost:4100, chromium, 1440x900"), "Staging http://localhost:4100, chromium, 1440x900");
  assert.equal(cleanEnvironment(undefined, ""), "");
  assert.equal(reproducedText({ reproduced: "yes", reviewNote: "Reproduced 2/2 with screenshots." }), "Yes (2/2)");
  assert.equal(reproducedText({ reproduced: "intermittent", reviewNote: "Happened 1 of 3 attempts" }), "Intermittent (1/3)");
  assert.equal(reproducedText({ reproduced: "intermittent", reviewNote: "Happened now and then" }), "Intermittent");
  assert.equal(reproducedText({ reproduced: "intermittent", environment: "chromium, 1 of 3 attempts" }), "Intermittent (1/3)");
  assert.equal(reproducedText({}), "Not stated");
  assert.deepEqual(parseGuideText("**Where to look:** `POST /api/cancel` refund line (confidence: high)\n**Why:** refunds the full total.\n**Suggested change:** refund only the cancelled slot.\n**Retest:** cancel 1 of 3 slots. Expected: 2500 back."), {
    whereToLook: "`POST /api/cancel` refund line", confidence: "high", why: "refunds the full total.",
    suggestedChange: "refund only the cancelled slot.", retest: "cancel 1 of 3 slots. Expected: 2500 back.",
  });
  assert.equal(parseGuideText("Check the sign-up handler."), null, "free text without labels is not a guide");
  assert.deepEqual(parseGuideText("**Where to look:** the refund calculation in `POST /api/bookings/:id/cancel`, confidence: medium"), { whereToLook: "the refund calculation in `POST /api/bookings/:id/cancel`", confidence: "medium" });
  assert.deepEqual(parseGuideText("Where to look: the handler for GET /bookings/:id (and POST /cancel). Confidence: low."), { whereToLook: "the handler for GET /bookings/:id (and POST /cancel)", confidence: "low" });
});

test("bug files: rendered from the board, hand-written guides kept, stale files removed", () => {
  const dir = runFolder();
  writeFileSync(join(dir, "evidence", "functional-1-signup.png"), "png");
  writeFileSync(join(dir, "evidence", "functional-1-cancel.png"), "png");
  const bug = (title: string, extra: Record<string, unknown> = {}) => ({
    agent: "functional-1", type: "bug", title, page: "/signup", severity: "High", priority: "P1",
    stepsToReproduce: ["Open /signup", "Leave the password empty", "Press \"Create account\""],
    expected: "An error under the password field.", actual: "The account is created.", reproduced: "yes",
    environment: "staging, chromium, 1440x900", evidence: [{ kind: "screenshot", path: "evidence/functional-1-signup.png" }], ...extra,
  });
  postFinding(dir, bug("Sign-up accepts an empty password <b>bold</b>"));                       // F-001
  postFinding(dir, bug("Cancelling one slot refunds the whole booking", { page: "/bookings", severity: "Critical", evidence: [{ kind: "screenshot", path: "evidence/functional-1-cancel.png" }], fixHint: "Where to look: POST /api/bookings/:id/cancel (confidence: medium) Why: the refund is the booking total." })); // F-002
  postFinding(dir, { updates: "F-001", agent: "reviewer-1", reviewedBy: "reviewer-1", reviewNote: "Reproduced 2/2." });

  // The Reporter wrote a guide for F-001 in the old style: a whole bug file under a BUG- id.
  mkdirSync(join(dir, "bugs"), { recursive: true });
  writeFileSync(join(dir, "bugs", "F-001.md"), "## [BUG-007] Sign-up accepts an empty password\n\n### Likely cause\nThe handler only validates a password that is present.\n\n### Fix guide\n**Where to look:** sign-up handler, password check (confidence: medium)\n**Retest:** empty password. Expected: an error, no account.\n");
  writeFileSync(join(dir, "bugs", "F-009.md"), `## [F-009] Gone\n\n---\n${FOOTER}\n`); // ours, for a finding no longer a bug

  const written = writeBugFiles(dir);
  assert.deepEqual(written.map((b) => b.finding.id), ["F-002", "F-001"], "most severe first");
  assert.ok(!existsSync(join(dir, "bugs", "F-009.md")), "our own stale file is removed");
  assert.ok(existsSync(join(dir, "bugs", "originals", "F-001.md")), "the hand-written file is kept in originals/");
  const store = readFixGuides(dir);
  assert.equal(store.aliases["BUG-007"], "F-001");

  const f1 = readFileSync(join(dir, "bugs", "F-001.md"), "utf8");
  assert.match(f1, /^## \[F-001\] Sign-up accepts an empty password/m);
  assert.match(f1, /\*\*Severity:\*\* High {3}\*\*Priority:\*\* P1/);
  assert.match(f1, /\*\*Reproduced:\*\* Yes \(2\/2\)/);
  assert.match(f1, /The handler only validates a password that is present/);
  assert.match(f1, /\*\*Where to look:\*\* sign-up handler, password check \(confidence: medium\)/);
  assert.match(f1, /1\. Open \/signup\n2\. Leave the password empty/);
  assert.ok(f1.trimEnd().endsWith(FOOTER));
  // Critical sorts first in the report; F-002's guide comes from the finder's hint.
  const f2 = readFileSync(join(dir, "bugs", "F-002.md"), "utf8");
  assert.match(f2, /\*\*Where to look:\*\* POST \/api\/bookings\/:id\/cancel \(confidence: medium\)/);
  assert.match(f2, /\*\*Retest:\*\* Repeat the steps to reproduce\. Expected: An error under the password field\./);

  // A second pass changes nothing and keeps the harvested guide.
  writeBugFiles(dir);
  assert.equal(readFileSync(join(dir, "bugs", "F-001.md"), "utf8"), f1);

  // The Reporter's structured guide wins over the harvested one.
  saveFixGuides(dir, [{ findingId: "F-001", whereToLook: "POST /signup", confidence: "high", retest: "Empty password. Expected: 400." }]);
  writeBugFiles(dir);
  assert.match(readFileSync(join(dir, "bugs", "F-001.md"), "utf8"), /\*\*Where to look:\*\* POST \/signup \(confidence: high\)/);

  // Marked not a bug: the file says so.
  writeBugFiles(dir, { feedback: { "F-002": { verdict: "not_a_bug", reason: "Refunds are by design." } } });
  assert.match(readFileSync(join(dir, "bugs", "F-002.md"), "utf8"), /\*\*Status:\*\* Not a bug/);

  // The HTML escapes board text and links ids.
  const html = reportHtml(dir);
  assert.ok(!html.includes("<b>bold</b>"), "board text is escaped");
  assert.match(html, /&lt;b&gt;bold&lt;\/b&gt;/);
  assert.match(html, /id="F-001"/);
  assert.ok(html.indexOf('id="F-002"') < html.indexOf('id="F-001"'), "Critical comes before High");
});

test("clips: the window starts after the previous job and stays within the limits", () => {
  // Evidence at 50 s and 58 s; another finding's evidence at 30 s; a 120 s video.
  const w = clipWindow([58, 50], [30], 120)!;
  assert.equal(w.from, 30.5, "never reaches back into the previous finding");
  assert.equal(w.to, 58 + CLIP.tail);
  assert.deepEqual(w.moments, [19.5, 27.5]);
  // No earlier job: up to the full lead-in.
  assert.equal(clipWindow([100], [], 200)!.from, 100 - CLIP.leadIn);
  // Short sessions still give the minimum length; long spreads are capped.
  const short = clipWindow([1], [], 3)!;
  assert.equal(short.from, 0);
  assert.equal(short.to, 3);
  const long = clipWindow([10, 200], [], 300)!;
  assert.equal(Math.round((long.to - long.from) * 100) / 100, CLIP.max);
  assert.equal(clipWindow([], [], 100), null);

  const s = (agent: string, start: number) => ({ agent, start });
  const finder = s("functional-1", 1), reviewer = s("reviewer-2", 5), other = s("exploratory-1", 0);
  assert.equal(chooseSession("functional-1", new Map<typeof finder, unknown[]>([[finder, [1, 2]], [reviewer, [1]], [other, [1, 2, 3]]])), reviewer, "a Reviewer's clean re-run first");
  assert.equal(chooseSession("functional-1", new Map<typeof finder, unknown[]>([[finder, [1]], [other, [1, 2, 3]]])), finder, "then the finder's own session");
  assert.equal(chooseSession("x", new Map()), null);
});

test("pdf: placeholder links become relative without moving a byte", () => {
  const body = `<< /A << /S /URI /URI (${REL_BASE}evidence/clips/F-001.webm) >> >>\n<< /Type /Page >> << /Type /Pages >> << /Type /Page >>\n<< /URI (https://example.com/x) >>`;
  const pdf = Buffer.from(`%PDF-1.7\n${body}\n%%EOF`, "latin1");
  const r = relativizePdfLinks(pdf);
  assert.equal(r.links, 1);
  assert.equal(r.pdf.length, pdf.length, "xref offsets stay valid");
  const text = r.pdf.toString("latin1");
  assert.match(text, /\/URI \(\.\/evidence\/clips\/F-001\.webm\) +>>/);
  assert.match(text, /\(https:\/\/example\.com\/x\)/, "other links are left alone");
  assert.equal(countPages(r.pdf), 2, "/Type /Pages is not a page");
});

test("markdown: links stay safe and run files can be rewritten", () => {
  const html = md("See [F-001](bugs/F-001.md), ![shot](evidence/a.png), [x](javascript:alert(1)) and ![remote](https://example.com/a.png).\n\n<script>alert(1)</script>", {
    link: (p) => `https://dash.local/files/${p}`, asset: (p) => `data:${p}`,
  });
  assert.match(html, /href="https:\/\/dash\.local\/files\/bugs\/F-001\.md"/);
  assert.match(html, /<img alt="shot" src="data:evidence\/a\.png"/);
  assert.ok(!/href="javascript:/i.test(html), "javascript: links are dropped");
  assert.ok(!html.includes("<img alt=\"remote\""), "remote images become links, never loads");
  assert.ok(!html.includes("<script>"), "raw HTML is escaped");
});

test("pack: report, bug files and their evidence; logs never; traces only when asked", () => {
  const dir = runFolder();
  writeFileSync(join(dir, "evidence", "functional-1-signup.png"), "png");
  writeFileSync(join(dir, "evidence", "exploratory-1-unrelated.png"), "png");
  postFinding(dir, {
    agent: "functional-1", type: "bug", title: "Sign-up accepts an empty password", page: "/signup", severity: "High", priority: "P1",
    stepsToReproduce: ["Open /signup"], expected: "An error.", actual: "An account.", evidence: [{ kind: "screenshot", path: "evidence/functional-1-signup.png" }],
  });
  postFinding(dir, { agent: "exploratory-1", type: "observation", title: "The footer link is grey on grey", evidence: [{ kind: "screenshot", path: "evidence/exploratory-1-unrelated.png" }] });
  // A trace written when functional-1's browser closed, after its evidence.
  writeFileSync(join(dir, "evidence", `functional-1-trace-${Date.now() + 5000}.zip`), "PK");
  for (const f of ["steps.jsonl", "events.jsonl", "report.md"]) writeFileSync(join(dir, f), "{}\n");
  mkdirSync(join(dir, "agents"));
  writeFileSync(join(dir, "agents", "functional-1.json"), "{}");
  writeBugFiles(dir);

  const c = packContents(dir);
  assert.ok(c.files.includes("bugs/F-001.md") && c.files.includes("report.md") && c.files.includes("evidence/functional-1-signup.png"));
  assert.ok(!c.files.some((f) => /steps\.jsonl|events\.jsonl|agents\//.test(f)), "logs and agent transcripts stay out");
  assert.ok(!c.files.includes("evidence/exploratory-1-unrelated.png"), "evidence of observations stays out");
  assert.equal(c.traces, 1);

  const out = join(dir, "pack.zip");
  const p = buildHandoffPack(dir, { out });
  const z = readZip(readFileSync(out));
  const top = packName(dir).replace(/\.zip$/, "");
  assert.equal(top, "tripwire-courtside-demo-2026-11-21T00-00-00");
  assert.equal(p.files, z.size);
  assert.ok(z.has(`${top}/README.txt`) && z.has(`${top}/bugs/F-001.md`));
  assert.ok([...z.keys()].some((k) => /functional-1-trace-\d+\.zip$/.test(k)));
  assert.match(z.get(`${top}/README.txt`)!.data.toString("utf8"), /log/i);

  const lean = buildHandoffPack(dir, { out: join(dir, "lean.zip"), traces: false });
  const zl = readZip(readFileSync(join(dir, "lean.zip")));
  assert.equal(lean.traces, 0);
  assert.ok(![...zl.keys()].some((k) => /-trace-\d+\.zip$/.test(k)), "no traces when left out");
  assert.match(lean.name, /-no-traces\.zip$/);
});
