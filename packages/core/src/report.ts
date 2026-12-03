// The run report: one self-contained HTML page (fonts and styles inline, evidence linked from the
// run folder) that reads well on screen in light or dark, and prints to a branded A4 PDF (pdf.ts).
// Facts come from the run's own files: the board, run.json, coverage.md and the clips. The
// Reporter's report.md supplies the narrative sections (summary, top risks, fix first, retest...).
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { cardStats } from "./arena/card-stats.ts";
import { crowdHtml, readCrowd } from "./crowd.ts";
import { join } from "node:path";
import { boardState } from "./board.ts";
import { agentName, collectBugs, finderOf, readFixGuides, SAFE_EVIDENCE, type BugContext, type Feedback } from "./bugfile.ts";
import { readClips, type Clip } from "./clips.ts";
import { timeSaved, hoursText } from "./timesaved.ts";

// Quotes are escaped too: report text often quotes the page under test, and a quote
// inside a link target must never turn into a new HTML attribute.
const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** Link and image targets: web links and paths inside the run folder only (no javascript:, data: and so on). */
const safeUrl = (u: string) => (/^(https?:\/\/|\.{0,2}\/|#|[\w-]+(\/|\.\w+|$))/i.test(u.trim()) && !/^\s*[a-z][\w+.-]*:(?!\/\/)/i.test(u) ? u.trim() : "#");

export interface MdOptions {
  /** Rewrites a run-relative link target (evidence/..., bugs/...). */
  link?: (path: string) => string;
  /** Rewrites a run-relative image source. Images from anywhere else become plain links. */
  asset?: (path: string) => string;
}

const runRelative = (u: string) => /^(\.\/)?(evidence|bugs)\/(?!.*\.\.)[\w@.\-/]+$/i.test(u);

function inline(s: string, o: MdOptions = {}) {
  const link = (u: string) => { const v = safeUrl(u); return runRelative(v) && o.link ? o.link(v.replace(/^\.\//, "")) : v; };
  return esc(s)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, src) => {
      const v = safeUrl(src);
      if (!runRelative(v)) return `<a href="${link(src)}">${alt || "image"}</a>`;
      return `<img alt="${alt}" src="${o.asset ? o.asset(v.replace(/^\.\//, "")) : v}" loading="lazy">`;
    })
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, text, href) => `<a href="${link(href)}">${text}</a>`);
}

/** Small Markdown subset: headings, lists, tables, code fences, paragraphs. */
export function md(src: string, o: MdOptions = {}): string {
  const out: string[] = [];
  const lines = src.replace(/\r/g, "").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^```/.test(l)) {
      const buf: string[] = [];
      while (++i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i]);
      out.push(`<pre><code>${esc(buf.join("\n"))}</code></pre>`);
    } else if (/^#{1,4} /.test(l)) {
      const n = l.match(/^#+/)![0].length;
      out.push(`<h${n}>${inline(l.slice(n + 1), o)}</h${n}>`);
    } else if (/^>\s?/.test(l)) {
      const buf: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^>\s?/, ""));
      i--;
      out.push(`<blockquote>${inline(buf.join(" "), o)}</blockquote>`);
    } else if (/^\|/.test(l)) {
      const rows: string[][] = [];
      while (i < lines.length && /^\|/.test(lines[i])) { rows.push(lines[i].split("|").slice(1, -1).map((c) => c.trim())); i++; }
      i--;
      const body = rows.filter((r) => !r.every((c) => /^:?-+:?$/.test(c)));
      if (body.length) out.push(`<div class="scroll"><table><thead><tr>${body[0].map((c) => `<th>${inline(c, o)}</th>`).join("")}</tr></thead><tbody>${body.slice(1).map((r) => `<tr>${r.map((c) => `<td>${inline(c, o)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
    } else if (/^\s*([-*]|\d+\.) /.test(l)) {
      const ordered = /^\s*\d+\./.test(l);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*]|\d+\.) /.test(lines[i])) { items.push(lines[i].replace(/^\s*([-*]|\d+\.) /, "")); i++; }
      i--;
      out.push(`<${ordered ? "ol" : "ul"}>${items.map((x) => `<li>${inline(x, o)}</li>`).join("")}</${ordered ? "ol" : "ul"}>`);
    } else if (l.trim()) {
      const buf = [l];
      while (i + 1 < lines.length && lines[i + 1].trim() && !/^(#|\||```|>|\s*([-*]|\d+\.) )/.test(lines[i + 1])) buf.push(lines[++i]);
      out.push(`<p>${inline(buf.join(" "), o)}</p>`);
    }
  }
  return out.join("\n");
}

// ---------- reading the run ----------

/** report.md split by "## " heading (lowercased), plus `_intro`: what comes before the first one. */
function narrative(text: string, aliases: Record<string, string>) {
  const fixed = text.replace(/\r/g, "").replace(/\bBUG-\d{3,}\b/g, (m) => aliases[m] ?? m);
  const map = new Map<string, string>();
  let key = "_intro";
  let buf: string[] = [];
  for (const l of fixed.split("\n")) {
    const h = /^##\s+(.+?)\s*$/.exec(l);
    if (h) { map.set(key, buf.join("\n").trim()); key = h[1].toLowerCase(); buf = []; continue; }
    if (/^#\s/.test(l)) continue; // the report's own title
    buf.push(l);
  }
  map.set(key, buf.join("\n").trim());
  return (...names: string[]) => { for (const n of names) { const v = map.get(n); if (v) return v; } return ""; };
}

function coverageTable(text: string) {
  const rows = text.split("\n").filter((l) => l.startsWith("|"));
  if (rows.length < 2) return null;
  const cells = (l: string) => l.split("|").slice(1, -1).map((c) => c.trim());
  const head = cells(rows[0]);
  const body = rows.slice(1).filter((r) => !/^\|\s*:?-+/.test(r)).map(cells);
  const totals: Record<string, number> = { Passed: 0, Failed: 0, Blocked: 0, "Not run": 0 };
  for (const r of body) for (const c of r.slice(1)) totals[c in totals ? c : "Not run"]++;
  return { columns: head.slice(1), rows: body.map((r) => ({ feature: r[0], cells: head.slice(1).map((_, i) => r[i + 1] || "Not run") })), totals };
}

const readJson = <T>(file: string): T | undefined => { try { return JSON.parse(readFileSync(file, "utf8")) as T; } catch { return undefined; } };

// ---------- formatting ----------

const money = (n: number) => `$${n.toFixed(2)}`;
const tokens = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(n));
function duration(ms: number) {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min ${s % 60} s`;
  return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function when(iso?: string) {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(+d)) return "";
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")} UTC`;
}
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

const VERDICT_TONE: Record<string, string> = { Ready: "pass", PASS: "pass", "Ready with risks": "review", WARN: "review", "Not ready": "fail", FAIL: "fail", Incomplete: "notrun", INCOMPLETE: "notrun" };
const CELL_TONE: Record<string, string> = { Passed: "pass", Failed: "fail", Blocked: "blocked", "Not run": "notrun" };
const SEVERITIES = ["Critical", "High", "Medium", "Low"] as const;

// ---------- fonts ----------

let fontCss: string | undefined;
function fonts() {
  if (fontCss !== undefined) return fontCss;
  const dir = new URL("../assets/fonts/", import.meta.url);
  const face = (file: string, family: string, weight: string) => {
    try { return `@font-face{font-family:"${family}";font-weight:${weight};font-style:normal;font-display:block;src:url(data:font/woff2;base64,${readFileSync(new URL(file, dir)).toString("base64")}) format("woff2")}`; } catch { return ""; }
  };
  fontCss = [face("poppins-500-latin.woff2", "Poppins", "500"), face("poppins-600-latin.woff2", "Poppins", "600"), face("poppins-700-latin.woff2", "Poppins", "700"), face("figtree-latin.woff2", "Figtree", "300 900"), face("jetbrains-mono-latin.woff2", "JetBrains Mono", "100 800")].join("\n");
  return fontCss;
}

const LOGO = `<svg viewBox="0 0 64 64" fill="none" aria-hidden="true"><rect width="64" height="64" rx="16" fill="#0E1116"/><rect x="9" y="22" width="6" height="24" rx="3" fill="#3A414D"/><rect x="49" y="22" width="6" height="24" rx="3" fill="#3A414D"/><path d="M15 27 L27 27 L32 37 L37 27 L49 27" stroke="#FF9F1C" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="12" cy="27" r="3.2" fill="#FF9F1C"/><circle cx="52" cy="27" r="3.2" fill="#FF9F1C"/><path d="M32 42 l2.6 4.4 l-2.6 4.4 l-2.6 -4.4 z" fill="#FFD27A"/></svg>`;
const WIRE = `<svg class="wire" viewBox="0 0 1000 20" preserveAspectRatio="none" aria-hidden="true"><path d="M0 5 H468 L500 16 L532 5 H1000" vector-effect="non-scaling-stroke"/></svg>`;

const CSS = `
:root{color-scheme:light dark;
--bg:#F6F4EF;--surface:#FFFFFF;--raised:#FBFAF7;--line:#E6E2D9;--text:#12151B;--muted:#5E6675;--amber:#FF9F1C;--amber-ink:#B45309;
--critical:#DC2626;--high:#F97316;--medium:#EAB308;--low:#64748B;--pass:#22C55E;--fail:#EF4444;--review:#EAB308;--notrun:#8A93A3;--blocked:#A855F7;
--head:Poppins,"Segoe UI",system-ui,sans-serif;--body:Figtree,"Segoe UI",system-ui,sans-serif;--mono:"JetBrains Mono",ui-monospace,Consolas,monospace}
@media (prefers-color-scheme:dark){:root{--bg:#090B0F;--surface:#10141A;--raised:#171C24;--line:#252B35;--text:#F4F1EA;--muted:#9AA3B2;--amber-ink:#FFB547}}
*{box-sizing:border-box}
html{background:var(--bg)}
body{margin:0;background:var(--bg);color:var(--text);font:15px/1.6 var(--body);-webkit-font-smoothing:antialiased}
.wrap{max-width:1040px;margin:0 auto;padding:40px 28px 72px}
a{color:var(--amber-ink);text-underline-offset:2px}
h1,h2,h3,h4{font-family:var(--head);line-height:1.25;margin:0}
h2{font-size:22px;font-weight:600;margin:44px 0 16px;display:flex;align-items:center;gap:10px}
h2::before{content:"";width:18px;height:2px;background:var(--amber);border-radius:2px}
h3{font-size:18px;font-weight:600}
h4{font-size:12px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);margin:18px 0 6px}
p{margin:0 0 10px}
code{font-family:var(--mono);font-size:.86em;background:var(--raised);border:1px solid var(--line);padding:1px 6px;border-radius:6px;overflow-wrap:anywhere}
pre{background:var(--raised);border:1px solid var(--line);padding:12px 14px;border-radius:12px;overflow:auto}pre code{background:none;border:0;padding:0}
blockquote{margin:10px 0;padding:10px 14px;border-left:3px solid var(--line);background:var(--raised);border-radius:0 10px 10px 0;color:var(--text)}
ul,ol{margin:0 0 10px;padding-left:22px}li{margin:3px 0}
.scroll{overflow-x:auto;position:relative}
table{width:100%;border-collapse:collapse;font-size:14px}
th,td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--line);vertical-align:top}
th{color:var(--muted);font-weight:600;font-size:12px;letter-spacing:.04em;text-transform:uppercase}
.muted{color:var(--muted)}
.cover{display:grid;grid-template-columns:1fr auto;gap:24px;align-items:center}
.brand{display:flex;align-items:center;gap:12px;margin-bottom:22px}.brand svg{width:40px;height:40px;flex:none}
.brand b{font:600 18px var(--head)}.brand span{color:var(--muted);font-size:13px}
.cover h1{font-size:34px;font-weight:700;letter-spacing:-.01em}
.cover .sub{color:var(--muted);margin-top:6px;font-size:14px}
.wire{display:block;width:100%;height:20px;margin:22px 0 4px}.wire path{stroke:var(--amber);stroke-width:2;fill:none}
.verdict{text-align:center;padding:16px 22px;border-radius:18px;border:2px solid var(--tone);background:color-mix(in srgb,var(--tone) 10%,var(--surface));min-width:210px}
.verdict small{display:block;font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);font-weight:600}
.verdict strong{display:block;font:700 26px var(--head);margin-top:2px}
.reason{margin-top:14px;font-size:16px}
.tone-pass{--tone:var(--pass)}.tone-fail{--tone:var(--fail)}.tone-review{--tone:var(--review)}.tone-notrun{--tone:var(--notrun)}.tone-blocked{--tone:var(--blocked)}
.note{margin:12px 0 0;padding:10px 14px;border-radius:12px;border:1px solid var(--line);background:var(--raised);font-size:14px}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(118px,1fr));gap:10px;margin-top:26px}
.tile{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:12px 14px}
.tile small{display:block;font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);font-weight:600}
.tile b{display:block;font:600 24px var(--head);margin-top:2px}.tile span{font-size:12.5px;color:var(--muted)}
.bars{display:grid;grid-template-columns:90px 1fr 34px;gap:8px 12px;align-items:center;margin-top:8px;max-width:560px}
.bars .track{height:12px;border-radius:6px;background:var(--raised);border:1px solid var(--line);overflow:hidden}
.bars .fill{height:100%;border-radius:0 6px 6px 0;background:var(--c)}
.bars .n{font-variant-numeric:tabular-nums;font-weight:600;text-align:right}
.sev{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:600;padding:2px 9px;border-radius:999px;border:1px solid color-mix(in srgb,var(--c) 50%,transparent);background:color-mix(in srgb,var(--c) 13%,transparent);white-space:nowrap}
.sev::before{content:"";width:7px;height:7px;border-radius:50%;background:var(--c)}
.c-critical{--c:var(--critical)}.c-high{--c:var(--high)}.c-medium{--c:var(--medium)}.c-low{--c:var(--low)}
.chip{display:inline-block;font-size:12px;font-weight:600;padding:2px 9px;border-radius:999px;border:1px solid var(--line);background:var(--raised);white-space:nowrap}
.chip.new{border-color:color-mix(in srgb,var(--fail) 55%,var(--line));color:var(--fail)}
.chip.base{color:var(--muted);border-style:dashed}
.chip.ticket{color:var(--amber-ink);text-decoration:none}
a.chip.ticket:hover{text-decoration:underline}
.crowd .bar{display:inline-block;width:150px;height:8px;border-radius:4px;background:rgba(127,127,127,.22);overflow:hidden;vertical-align:middle}
.crowd .bar i{display:block;height:100%;background:#FF9F1C}
.change{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:18px}
.change .files code{word-break:break-all}
.id{font-family:var(--mono);font-size:13px;font-weight:600;white-space:nowrap}
.card{background:var(--surface);border:1px solid var(--line);border-radius:16px;padding:18px 20px}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:16px}
.bug{background:var(--surface);border:1px solid var(--line);border-radius:18px;padding:20px 22px;margin:18px 0;position:relative;overflow:hidden}
.bug::before{content:"";position:absolute;inset:0 auto 0 0;width:4px;background:var(--c)}
.bug-h{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px}
.meta{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:6px 24px;margin:14px 0 0;font-size:13.5px}
.meta div{display:flex;gap:8px}.meta dt{color:var(--muted);min-width:92px;flex:none}.meta dd{margin:0;overflow-wrap:anywhere}
.ea{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:6px}
.ea>div{border:1px solid var(--line);border-radius:12px;padding:10px 12px;background:var(--raised)}
.ea .actual{border-color:color-mix(in srgb,var(--fail) 45%,var(--line))}
.ea h4{margin-top:0}
.clip{display:grid;grid-template-columns:minmax(0,1.35fr) minmax(0,1fr);gap:16px;align-items:start;margin-top:4px}
.clip video,.clip .poster img{width:100%;border-radius:12px;border:1px solid var(--line);background:#000;display:block}
.poster{position:relative;display:block}
.play{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:54px;height:54px;border-radius:50%;background:rgba(9,11,15,.72);border:2px solid #FF9F1C}
.play::after{content:"";position:absolute;left:21px;top:15px;border-left:17px solid #FF9F1C;border-top:11px solid transparent;border-bottom:11px solid transparent}
.clip-cap{font-size:13.5px}.clip-cap .times a{font-family:var(--mono);font-weight:600}
.shots{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px;margin:0}
.shots figure{margin:0}.shots a{display:block}
.shots img{width:100%;max-height:340px;object-fit:contain;object-position:top;border-radius:10px;border:1px solid var(--line);background:var(--raised);display:block}
.shots figcaption{font-size:12.5px;color:var(--muted);margin-top:4px}
.files{list-style:none;padding:0;font-size:13.5px}.files li{display:flex;gap:8px;align-items:baseline;margin:5px 0}.files li>div{min-width:0;overflow-wrap:anywhere}.files code{font-size:12px}
.kind{font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.05em;color:var(--muted);min-width:76px;flex:none}
.guide{margin-top:18px;border:1px solid color-mix(in srgb,var(--amber) 55%,var(--line));background:color-mix(in srgb,var(--amber) 7%,var(--surface));border-radius:14px;padding:12px 16px}
.guide h4{margin-top:0;color:var(--amber-ink)}.guide p{margin:4px 0}.guide b{font-weight:600}
.conf{font-size:12px;font-weight:600;padding:1px 8px;border-radius:999px;border:1px solid var(--line);margin-left:6px;white-space:nowrap}
.src{font-size:12.5px;color:var(--muted);margin-top:6px}
.cov td{white-space:nowrap}.cov td:first-child{white-space:normal;font-weight:600}
.cell{display:inline-flex;align-items:center;gap:6px;font-size:12.5px}
.cell::before{content:"";width:8px;height:8px;border-radius:2px;background:var(--tone)}
.totals{display:flex;gap:14px;flex-wrap:wrap;font-size:13.5px;margin-top:10px}
.prose>:last-child{margin-bottom:0}
.foot{color:var(--muted);font-size:13px;margin-top:56px;border-top:1px solid var(--line);padding-top:16px}
.print{display:none}
@media (max-width:760px){.cover,.cols,.ea,.clip,.change{grid-template-columns:1fr}.verdict{min-width:0}}
@page{size:A4;margin:14mm 12mm 16mm}
@media print{
:root{--bg:#FFFFFF;--surface:#FFFFFF;--raised:#F6F4EF;--line:#E2DDD2;--text:#12151B;--muted:#5E6675;--amber-ink:#B45309}
html,body{background:#fff}body{font-size:10pt;line-height:1.5}
.wrap{max-width:none;padding:0}
.screen{display:none!important}.print{display:block}
h2{font-size:15pt;margin:22px 0 10px;break-after:avoid}
.cover h1{font-size:24pt}
.tiles{grid-template-columns:repeat(4,1fr)}
.tile,.bars,.verdict,.ea>div,.clip,.shots figure,.guide,.meta,blockquote,tr{break-inside:avoid}
.bug{border-radius:12px;padding:14px 16px;margin:0}
.bugs{break-before:page}.bug+.bug{break-before:page}
h2+p,h3+p,h3,h4{break-after:avoid}
table{font-size:8.5pt}th,td{padding:5px 8px}
.foot{margin-top:18px;padding-top:8px;font-size:8pt;break-before:avoid}
/* A4's printable width (about 700 CSS px) falls under the phone breakpoint, so the two-column
   layouts come back here, and media is capped so a bug fits on a page (portrait clips too). */
.ea{grid-template-columns:1fr 1fr}
.clip{grid-template-columns:minmax(0,1.25fr) minmax(0,1fr)}
.clip .poster img{width:auto;max-width:100%;max-height:72mm;margin:0 auto;object-fit:contain}
.shots{grid-template-columns:repeat(3,minmax(0,1fr))}
.shots img{max-height:58mm}
a{color:#B45309}
.scroll{overflow:visible}
}`;

// ---------- rendering ----------

export interface ReportOptions {
  /** Prefix for links to run files ("" keeps them relative to the run folder). */
  linkBase?: string;
  /** Prefix for images and video the page loads itself ("" = relative to the run folder). */
  assetBase?: string;
  /** Verdicts people gave in the dashboard (Mark not a bug, Confirm). */
  feedback?: Feedback;
  clips?: Clip[];
}

export function reportHtml(dir: string, opts: ReportOptions = {}): string {
  const read = (f: string) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), "utf8") : "");
  const run = readJson<Record<string, any>>(join(dir, "run.json")) ?? {};
  const linkBase = opts.linkBase ?? "", assetBase = opts.assetBase ?? "";
  // Only run-relative paths of known shape ever become URLs; the rest prints as text.
  const fileHref = (p: string) => esc(`${linkBase}${p}`);
  const fileSrc = (p: string) => esc(`${assetBase}${p}`);
  const mdo: MdOptions = { link: (p) => `${linkBase}${p}`, asset: (p) => `${assetBase}${p}` };

  const clips = opts.clips ?? readClips(dir);
  const all = collectBugs(dir, { feedback: opts.feedback, clips });
  const bugs = all.filter((b) => b.status !== "Not a bug");
  const dismissed = all.filter((b) => b.status === "Not a bug");
  const board = boardState(dir).filter((f) => !f.duplicateOf);
  const review = board.filter((f) => f.type === "needs_review");
  const observations = board.filter((f) => f.type === "observation");
  const clipOf = new Map(clips.map((c) => [c.findingId, c]));
  const ids = new Set(all.map((b) => b.finding.id));
  const store = readFixGuides(dir);
  const say = narrative(read("report.md"), store.aliases);
  const cov = coverageTable(read("coverage.md"));
  const cost = run.cost as { totalUsd?: number; totalTokens?: number; budgetUsd?: number; agents?: { agentId: string; calls: number; costUsd: number; usage?: Record<string, number> }[] } | undefined;
  const pr = run.kind === "pr" && run.pr ? run.pr as { number?: number; title?: string; url?: string; base: string; head: string; baseSha?: string; headSha?: string; headUrl?: string; baseUrl?: string } : undefined;
  const change = pr ? readJson<{ summary: { files: { path: string; oldPath?: string; status: string; additions: number; deletions: number; binary?: boolean; class: string }[]; additions: number; deletions: number; kind: string; headTitle?: string }; plan: { source: string; risk: string; riskReason: string; agents: { type: string; scope: string[]; why: string }[]; notes?: string[] } | null; impact?: { changedAreas?: { file: string; features?: string[]; risk: string; summary: string; noise?: boolean }[] } }>(join(dir, "change-impact.json")) : null;
  const baseName = pr?.base ?? "the base branch";
  const onBaseOf = (f: { onBase?: string }) => pr && f.onBase === "reproduces";
  const prChip = (f: { onBase?: string }) => (pr ? (onBaseOf(f) ? `<span class="chip base">Already on ${esc(baseName)}</span>` : `<span class="chip new">New in this change</span>`) : "");
  const agentFiles = existsSync(join(dir, "agents")) ? readdirSync(join(dir, "agents")).filter((f) => f.endsWith(".json")).map((f) => readJson<Record<string, any>>(join(dir, "agents", f))).filter(Boolean) as Record<string, any>[] : [];

  /** Bug ids in narrative text link to their cards (only in text, never inside tags or links). */
  const linkIds = (html: string) => {
    let inA = 0;
    return html.split(/(<[^>]+>)/).map((part) => {
      if (part.startsWith("<")) { if (/^<a\b/i.test(part)) inA++; else if (/^<\/a>/i.test(part)) inA = Math.max(0, inA - 1); return part; }
      return inA ? part : part.replace(/\bF-\d{3,}\b/g, (id) => (ids.has(id) ? `<a href="#${id}">${id}</a>` : id));
    }).join("");
  };
  const prose = (text: string) => (text ? `<div class="prose">${linkIds(md(text, mdo))}</div>` : "");

  // ----- cover -----
  const verdict = String(run.verdict ?? (run.status === "running" ? "In progress" : "Incomplete"));
  const tone = VERDICT_TONE[verdict] ?? "notrun";
  const intro = say("_intro").replace(/^\*\*Verdict:[^\n]*\n?/m, "").trim();
  const reasonMd = say("verdict reason") || (/^\*\*Verdict:[^*]*\*\*[ 	]*(\S.*)$/m.exec(read("report.md"))?.[1] ?? "");
  const notes = intro.split("\n").filter((l) => /^>\s/.test(l)).map((l) => l.replace(/^>\s*/, ""));
  const summaryMd = say("summary", "executive summary") || intro.split("\n").filter((l) => !/^>\s/.test(l)).join("\n").trim();
  const started = run.startedAt ? Date.parse(run.startedAt) : NaN, ended = run.endedAt ? Date.parse(run.endedAt) : NaN;
  const cells = cov ? Object.values(cov.totals).reduce((a, b) => a + b, 0) : 0;
  const ran = cov ? cov.totals.Passed + cov.totals.Failed + cov.totals.Blocked : 0;
  const team = cost?.agents?.length ?? (agentFiles.length || new Set(board.map((f) => finderOf(f))).size);
  const app = run.mode === "app";
  const fresh = bugs.filter((b) => !onBaseOf(b.finding));
  const tiles = [
    pr
      ? ["New bugs", String(fresh.length), `${SEVERITIES.map((s) => `${fresh.filter((b) => b.finding.severity === s).length} ${s.toLowerCase()}`).filter((t) => !t.startsWith("0 ")).join(" · ") || "none"}${bugs.length > fresh.length ? ` · ${bugs.length - fresh.length} already on ${baseName}` : ""}`]
      : ["Confirmed bugs", String(bugs.length), SEVERITIES.map((s) => `${bugs.filter((b) => b.finding.severity === s).length} ${s.toLowerCase()}`).filter((t) => !t.startsWith("0 ")).join(" · ") || "none"],
    ["Needs review", String(review.length), review.length ? "not yet confirmed" : "nothing waiting"],
    ["Coverage", cov ? `${ran}/${cells}` : "n/a", cov ? `${cov.totals.Passed} passed · ${cov.totals.Failed} failed · ${cov.totals.Blocked} blocked` : "no matrix recorded"],
    ["Spend", app && cost?.totalUsd !== undefined ? money(cost.totalUsd) : "Your plan", app && cost?.budgetUsd ? `of ${money(cost.budgetUsd)} budget` : app ? "" : "Claude Code mode"],
    ["Tokens", cost?.totalTokens ? tokens(cost.totalTokens) : "n/a", cost?.totalTokens ? "in and out, all agents" : ""],
    ["Time", Number.isFinite(started) && Number.isFinite(ended) ? duration(ended - started) : "n/a", when(run.startedAt)],
    ["Team", String(team), team === 1 ? "agent" : "agents, Lead included"],
  ];
  const maxSev = Math.max(1, ...SEVERITIES.map((s) => bugs.filter((b) => b.finding.severity === s).length));

  const cover = `
<header class="cover">
  <div>
    <div class="brand">${LOGO}<div><b>Tripwire QA</b><br><span>${esc(run.kind ?? "full")} run · ${esc(run.id ?? "")}</span></div></div>
    <h1>${esc(run.project || "QA report")}</h1>
    <p class="sub">${[pr ? `${pr.number ? `PR #${esc(pr.number)} · ` : ""}<code>${esc(pr.head)}</code> into <code>${esc(pr.base)}</code>` : "", run.target && `Target <code>${esc(run.target)}</code>`, when(run.startedAt), app ? "App mode" : "Claude Code mode", !pr && run.prNumber ? `PR #${esc(run.prNumber)}` : ""].filter(Boolean).join(" · ")}</p>
    ${pr?.title ? `<p class="sub">${esc(pr.title)}</p>` : ""}
  </div>
  <div class="verdict tone-${tone}"><small>Verdict</small><strong>${esc(verdict)}</strong></div>
</header>
${WIRE}
${reasonMd ? `<div class="reason">${linkIds(md(reasonMd, mdo))}</div>` : ""}
${[...notes, ...(Array.isArray(run.verdictNotes) ? (run.verdictNotes as string[]).filter((n) => !notes.includes(n)) : [])].map((n) => `<p class="note">${linkIds(md(n, mdo).replace(/^<p>|<\/p>$/g, ""))}</p>`).join("")}
${dismissed.length ? `<p class="note">Your team marked ${dismissed.length === 1 ? "1 bug" : `${dismissed.length} bugs`} not a bug after the run (${dismissed.map((b) => b.finding.id).join(", ")}). The counts below leave ${dismissed.length === 1 ? "it" : "them"} out; the verdict is the run's own.</p>` : ""}
<div class="tiles">${tiles.map(([k, v, s]) => `<div class="tile"><small>${esc(k)}</small><b>${esc(v)}</b><span>${esc(s)}</span></div>`).join("")}</div>`;

  const severity = `
<h2>Bugs by severity</h2>
<div class="bars" role="img" aria-label="${esc(SEVERITIES.map((s) => `${s} ${bugs.filter((b) => b.finding.severity === s).length}`).join(", "))}">
${SEVERITIES.map((s) => { const n = bugs.filter((b) => b.finding.severity === s).length; return `<span class="sev c-${s.toLowerCase()}">${s}</span><div class="track"><div class="fill c-${s.toLowerCase()}" style="width:${n ? Math.max(4, (n / maxSev) * 100) : 0}%"></div></div><span class="n">${n}</span>`; }).join("\n")}
</div>`;

  // ----- bug table -----
  const table = bugs.length ? `
<h2>Confirmed bugs</h2>
<div class="scroll"><table>
<thead><tr><th>ID</th><th>Severity</th><th>Priority</th><th>Title</th><th>Page</th><th>Clip</th></tr></thead>
<tbody>${bugs.map((b) => { const f = b.finding; return `<tr><td><a class="id" href="#${f.id}">${f.id}</a></td><td><span class="sev c-${(f.severity ?? "low").toLowerCase()}">${esc(f.severity ?? "")}</span></td><td>${esc(f.priority ?? "")}</td><td>${esc(f.title)}${pr ? ` ${prChip(f)}` : ""}</td><td>${f.page ? `<code>${esc(f.page)}</code>` : ""}</td><td>${b.clip ? `<a href="${fileHref(b.clip.file)}">${Math.round(b.clip.seconds)} s</a>` : `<span class="muted">none</span>`}</td></tr>`; }).join("")}</tbody>
</table></div>` : `<h2>Confirmed bugs</h2><p>No confirmed bugs in this run.</p>`;

  // ----- fix first and retest (the Reporter's, or built from the guides) -----
  const fixFirst = say("what to fix first", "fix first") || bugs.slice(0, 5).map((b, i) => `${i + 1}. **${b.finding.id}** (${b.finding.severity}, ${b.finding.priority}): ${b.guide.suggestedChange ?? `where to look: ${b.guide.whereToLook}`}`).join("\n");
  const retest = say("what to retest", "retest") || bugs.map((b) => `- **${b.finding.id}:** ${b.guide.retest ?? "repeat the steps to reproduce"}`).join("\n");
  const actions = bugs.length || fixFirst ? `
<div class="cols">
  <section><h2>What to fix first</h2>${prose(fixFirst) || "<p>Nothing to fix.</p>"}</section>
  <section><h2>What to retest</h2>${prose(retest) || "<p>Nothing to retest.</p>"}</section>
</div>` : "";

  // ----- bug cards -----
  const card = (b: BugContext) => {
    const f = b.finding;
    const sev = (f.severity ?? "Low").toLowerCase();
    const shots = (f.evidence ?? []).filter((e) => SAFE_EVIDENCE.test(e.path) && /\.(png|jpe?g|webp|gif)$/i.test(e.path));
    const files = (f.evidence ?? []).filter((e) => !shots.includes(e) && !(b.clip && e.path === b.clip.source));
    const meta: [string, string][] = [
      ["Found by", esc(b.foundBy)], ["Reviewed by", esc(b.reviewedBy ?? "not reviewed yet")], ["Reproduced", esc(b.reproduced)],
      ...(b.environment ? [["Environment", esc(b.environment)] as [string, string]] : []),
      ...(f.page ? [["Page", `<code>${esc(f.page)}</code>`] as [string, string]] : []),
      ...(f.element ? [["Element", esc(f.element)] as [string, string]] : []),
      ...(b.duplicates.length ? [["Also filed as", esc(b.duplicates.map((d) => d.id).join(", "))] as [string, string]] : []),
      ...(pr ? [["On " + esc(baseName), esc(f.onBase === "reproduces" ? "reproduces: it was there before this change" : f.onBase === "does not reproduce" ? "does not reproduce: this change caused it" : "not checked: counted as new")] as [string, string]] : []),
    ];
    const c = b.clip;
    const clipHtml = c ? `
<h4>Video clip</h4>
<div class="clip">
  <div>
    <video class="screen" controls preload="none" src="${fileSrc(c.file)}"${c.poster ? ` poster="${fileSrc(c.poster)}"` : ""}></video>
    <a class="print poster" href="${fileHref(c.file)}">${c.poster ? `<img src="${fileSrc(c.poster)}" alt="Frame of the ${f.id} clip where the bug shows">` : ""}<span class="play"></span></a>
  </div>
  <div class="clip-cap">
    <p><b>${Math.round(c.seconds)} s</b> cut from ${esc(c.agent)}'s session video, ${clock(c.from)} to ${clock(c.to)}${c.matched ? "" : " (times estimated)"}.</p>
    ${c.moments.length ? `<p class="times">Evidence on screen at ${[...new Map(c.moments.map((m) => [clock(m), m])).entries()].map(([t, m]) => `<a href="${fileHref(c.file)}#t=${m}">${t}</a>`).join(", ")}.</p>` : ""}
    <p><a href="${fileHref(c.file)}">Open the clip</a> · <a href="${fileHref(c.source)}">full session video</a></p>
    <p class="muted"><code>${esc(c.file)}</code></p>
  </div>
</div>` : "";
    const g = b.guide;
    return `
<article class="bug c-${sev}" id="${f.id}">
  <div class="bug-h"><span class="id">${f.id}</span><span class="sev c-${sev}">${esc(f.severity ?? "Not set")}</span><span class="chip">${esc(f.priority ?? "No priority")}</span><span class="chip">${esc(b.status)}</span>${prChip(f)}${b.tickets.map((t) => (t.url ? `<a class="chip ticket" href="${esc(t.url)}">${esc(t.key)}</a>` : `<span class="chip ticket">${esc(t.key)}</span>`)).join("")}</div>
  <h3>${esc(f.title)}</h3>
  <dl class="meta">${meta.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>
  <h4>Steps to reproduce</h4>
  ${(f.stepsToReproduce ?? []).length ? `<ol>${f.stepsToReproduce!.map((s) => `<li>${esc(s.replace(/^\d+[.)]\s*/, ""))}</li>`).join("")}</ol>` : "<p class=\"muted\">Not recorded.</p>"}
  <div class="ea"><div><h4>Expected</h4><p>${esc(f.expected ?? "Not recorded.")}</p></div><div class="actual"><h4>Actual</h4><p>${esc(f.actual ?? "Not recorded.")}</p></div></div>
  ${clipHtml}
  ${shots.length ? `<h4>Screenshots</h4><div class="shots">${shots.map((e) => `<figure><a href="${fileHref(e.path)}"><img loading="lazy" src="${fileSrc(e.path)}" alt="${esc(e.caption ?? e.path)}"></a><figcaption>${esc(e.caption ?? e.path.split("/").pop())}</figcaption></figure>`).join("")}</div>` : ""}
  ${files.length || b.traces.length ? `<h4>Other evidence</h4><ul class="files">${files.map((e) => `<li><span class="kind">${esc(e.kind)}</span><div>${SAFE_EVIDENCE.test(e.path) ? `<a href="${fileHref(e.path)}">${esc(e.path.split("/").pop())}</a>` : `<code>${esc(e.path)}</code>`}${e.caption ? ` <span class="muted">${esc(e.caption)}</span>` : ""}</div></li>`).join("")}${b.traces.map((t) => `<li><span class="kind">trace</span><div><a href="${fileHref(t.path)}">${esc(t.agent)}'s browser session</a> <span class="muted">open with</span> <code>npx playwright show-trace ${esc(t.path)}</code></div></li>`).join("")}</ul>` : ""}
  ${f.reviewNote ? `<h4>Review note</h4><blockquote>${esc(f.reviewNote)}</blockquote>` : ""}
  ${b.challenge ? `<h4>Challenge round</h4><p>Survived with <b>${b.challenge.score} of 100</b>${b.challenge.judgedBy ? ` from ${esc(b.challenge.judgedBy)}` : ""}. A Skeptic attacked this bug before it was confirmed.</p>${b.challenge.beaten.length ? `<p class="muted">Attacks it beat:</p><ul>${b.challenge.beaten.map((a) => `<li><b>${esc(a.level)}</b> ${esc(a.title)}${a.answer ? `<br><span class="muted">${esc(a.answer)}</span>` : ""}</li>`).join("")}</ul>` : ""}${b.challenge.conceded.length ? `<p class="muted">Points it conceded (none fatal):</p><ul>${b.challenge.conceded.map((a) => `<li><b>${esc(a.level)}</b> ${esc(a.title)}</li>`).join("")}</ul>` : ""}${!b.challenge.beaten.length && !b.challenge.conceded.length ? `<p class="muted">The Skeptic found nothing to attack.</p>` : ""}${b.challenge.witness ? `<p><b>Video witness:</b> ${esc(b.challenge.witness)}${typeof b.challenge.witnessSecond === "number" && b.clip ? ` <a href="${fileHref(b.clip.file)}#t=${b.challenge.witnessSecond}">Jump to that moment</a>` : ""}</p>` : ""}` : ""}
  ${b.likelyCause ? `<h4>Likely cause</h4><p>${esc(b.likelyCause)}</p>` : ""}
  <div class="guide">
    <h4>Fix guide</h4>
    <p><b>Where to look:</b> ${esc(g.whereToLook)} <span class="conf">confidence: ${esc(g.confidence)}</span></p>
    ${g.why ? `<p><b>Why:</b> ${esc(g.why)}</p>` : ""}
    ${g.suggestedChange ? `<p><b>Suggested change:</b> ${esc(g.suggestedChange)}</p>` : ""}
    ${g.retest ? `<p><b>Retest:</b> ${esc(g.retest)}</p>` : ""}
    ${b.fixArena ? `<p class="src">This guide won a Fix Guide arena against ${b.fixArena.rivals} other proposal${b.fixArena.rivals === 1 ? "" : "s"} (approach: ${esc(b.fixArena.approach)}, ${b.fixArena.score} of 100). ${esc(b.fixArena.reason)}${b.fixArena.survived.length ? ` Attacks it survived: ${esc(b.fixArena.survived.join("; "))}.` : ""}</p>` : ""}
    ${b.guideSource === "agent" ? `<p class="src">From the finder's own hint on the board.</p>` : b.guideSource === "page" ? `<p class="src">No code or network evidence points at a file yet, so this guide only names the screen.</p>` : ""}
  </div>
  ${b.status === "Not a bug" ? `<p class="note">Marked not a bug by your team${b.statusReason ? `: ${esc(b.statusReason)}` : "."}</p>` : ""}
</article>`;
  };

  const cards = bugs.length ? `<section class="bugs"><h2>Bug details</h2>${bugs.map(card).join("")}</section>` : "";

  // ----- user crowd -----
  const crowd = readCrowd(dir);
  const crowdSection = crowd ? crowdHtml(crowd, (x) => esc(x), fileHref) : "";

  // ----- tester cards -----
  const stats = cardStats(dir);
  const cardTable = (title: string, rows: { name: string; agents: number; bugs: number; findings: number }[]) => `<div><h4>${title}</h4><table><thead><tr><th>${title.replace(/s$/, "")}</th><th>Testers</th><th>Confirmed bugs</th><th>All findings</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${esc(r.name)}</td><td>${r.agents}</td><td>${r.bugs}</td><td>${r.findings}</td></tr>`).join("")}</tbody></table></div>`;
  const cardsHtml = stats ? `<section><h2>Tester cards</h2>
<p>${stats.agents.length} testers shared a scope and each was dealt a different card: who they are, where they go and how they push. Counts are by the tester that first filed a finding. Deal seed: <code>${esc(stats.seed)}</code>.</p>
<div class="scroll"><table><thead><tr><th>Tester</th><th>Card</th><th>Confirmed bugs</th><th>All findings</th></tr></thead><tbody>${stats.agents.map((a) => `<tr><td>${esc(agentName(a.id))}</td><td>${esc(a.card)}</td><td>${a.bugs}</td><td>${a.findings}</td></tr>`).join("")}</tbody></table></div>
${cardTable("Personas", stats.personas)}${cardTable("Tours", stats.tours)}${cardTable("Techniques", stats.techniques)}
<p class="muted">A small crowd is a hint, not a statistic: a card that found nothing here may still be the one that finds the next bug.</p>
</section>` : "";

  // ----- the rest -----
  const reviewHtml = review.length ? `
<h2>Waiting for review</h2>
<p class="muted">Not confirmed: each needs a person or a Reviewer to reproduce it before it counts.</p>
${review.map((f) => { const c = clipOf.get(f.id); return `<div class="card" id="${f.id}" style="margin:10px 0"><div class="bug-h"><span class="id">${f.id}</span>${f.severity ? `<span class="sev c-${f.severity.toLowerCase()}">${esc(f.severity)} as filed</span>` : ""}<span class="chip">${esc(agentName(finderOf(f)))}</span></div><h3>${esc(f.title)}</h3>${f.reviewNote ? `<p class="muted" style="margin-top:8px">${esc(f.reviewNote)}</p>` : f.actual ? `<p style="margin-top:8px">${esc(f.actual)}</p>` : ""}<ul class="files">${c ? `<li><span class="kind">clip</span><a href="${fileHref(c.file)}">${esc(c.file.split("/").pop())}</a> <span class="muted">${Math.round(c.seconds)} s</span></li>` : ""}${(f.evidence ?? []).map((e) => `<li><span class="kind">${esc(e.kind)}</span>${SAFE_EVIDENCE.test(e.path) ? `<a href="${fileHref(e.path)}">${esc(e.path.split("/").pop())}</a>` : `<code>${esc(e.path)}</code>`}</li>`).join("")}</ul></div>`; }).join("")}` : "";

  const dismissedHtml = dismissed.length ? `<h2>Marked not a bug</h2><div class="scroll"><table><thead><tr><th>ID</th><th>Title</th><th>Reason</th></tr></thead><tbody>${dismissed.map((b) => `<tr><td class="id">${b.finding.id}</td><td>${esc(b.finding.title)}</td><td>${esc(b.statusReason ?? "")}</td></tr>`).join("")}</tbody></table></div>` : "";

  const obsHtml = observations.length ? `<h2>Observations</h2><p class="muted">Things agents noticed that are not bugs, or not yet.</p><div class="scroll"><table><thead><tr><th>ID</th><th>Title</th><th>Page</th><th>Agent</th></tr></thead><tbody>${observations.map((f) => `<tr><td class="id">${f.id}</td><td>${esc(f.title)}</td><td>${f.page ? `<code>${esc(f.page)}</code>` : ""}</td><td>${esc(finderOf(f))}</td></tr>`).join("")}</tbody></table></div>` : "";

  const covHtml = cov ? `
<h2>Coverage</h2>
<div class="scroll"><table class="cov"><thead><tr><th>Feature</th>${cov.columns.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead>
<tbody>${cov.rows.map((r) => `<tr><td>${esc(r.feature)}</td>${r.cells.map((v) => `<td><span class="cell tone-${CELL_TONE[v] ?? "notrun"}">${esc(v)}</span></td>`).join("")}</tr>`).join("")}</tbody></table></div>
<div class="totals">${Object.entries(cov.totals).map(([k, v]) => `<span class="cell tone-${CELL_TONE[k]}">${esc(k)}: <b>${v}</b></span>`).join("")}</div>` : "";

  const plan = readJson<{ features?: { name: string; risk?: string; routes?: string[] }[]; criticalFlows?: string[]; outOfScope?: { item: string; reason: string }[] }>(join(dir, "plan.json"));
  const planHtml = plan?.features?.length ? `
<h2>Plan</h2>
<div class="cols">
  <section><h4>Features by risk</h4><ul>${plan.features.map((p) => `<li>${p.risk ? `<span class="sev c-${String(p.risk).toLowerCase()}">${esc(p.risk)}</span> ` : ""}${esc(p.name)}</li>`).join("")}</ul></section>
  <section>${plan.criticalFlows?.length ? `<h4>Critical flows</h4><ul>${plan.criticalFlows.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>` : ""}${plan.outOfScope?.length ? `<h4>Out of scope</h4><ul>${plan.outOfScope.map((o) => `<li>${esc(o.item)}: <span class="muted">${esc(o.reason)}</span></li>`).join("")}</ul>` : ""}</section>
</div>` : prose(say("plan")) ? `<h2>Plan</h2>${prose(say("plan"))}` : "";

  const a11y = say("accessibility summary", "accessibility"), perf = say("performance summary", "performance");
  const qualityHtml = a11y || perf ? `
<div class="cols">
  <section><h2>Accessibility</h2>${prose(a11y) || "<p class=\"muted\">Not in this run's report.</p>"}</section>
  <section><h2>Performance</h2>${prose(perf) || "<p class=\"muted\">Not in this run's report.</p>"}</section>
</div>` : "";

  const byId = new Map(agentFiles.map((a) => [a.id, a]));
  const teamRows = cost?.agents?.length
    ? cost.agents.map((a) => ({ id: a.agentId, model: byId.get(a.agentId)?.model ?? (a.agentId === "lead" ? run.models?.lead && `${run.models.lead.provider}:${run.models.lead.model}` : a.agentId === "report" ? run.models?.cheap && `${run.models.cheap.provider}:${run.models.cheap.model}` : ""), status: byId.get(a.agentId)?.status ?? (a.agentId === "lead" || a.agentId === "report" ? "done" : ""), steps: byId.get(a.agentId)?.result?.stepsUsed, budget: byId.get(a.agentId)?.stepBudget, calls: a.calls, tokens: Object.values(a.usage ?? {}).reduce((x, y) => x + Number(y || 0), 0), cost: a.costUsd }))
    : agentFiles.map((a) => ({ id: a.id, model: a.model, status: a.status, steps: a.result?.stepsUsed, budget: a.stepBudget, calls: undefined as number | undefined, tokens: undefined as number | undefined, cost: undefined as number | undefined }));
  const teamHtml = teamRows.length ? `
<h2>Team and cost</h2>
<div class="scroll"><table><thead><tr><th>Agent</th><th>Model</th><th>Status</th><th>Steps</th><th>Calls</th><th>Tokens</th><th>Cost</th></tr></thead>
<tbody>${teamRows.map((r) => `<tr><td>${esc(agentName(r.id))}</td><td><code>${esc(String(r.model ?? "").replace(/^[a-z]+:/, ""))}</code></td><td>${esc(r.status ?? "")}</td><td>${r.steps !== undefined ? `${r.steps}${r.budget ? ` / ${r.budget}` : ""}` : ""}</td><td>${r.calls ?? ""}</td><td>${r.tokens ? tokens(r.tokens) : ""}</td><td>${r.cost !== undefined ? money(r.cost) : ""}</td></tr>`).join("")}</tbody></table></div>` : "";

  // ----- which model did what (App mode) -----
  const shares = new Map<string, { agents: string[]; calls: number; tokens: number; cost: number | null }>();
  for (const a of cost?.agents ?? []) {
    for (const [m, sh] of Object.entries((a as { byModel?: Record<string, { calls: number; tokens: number; costUsd: number | null }> }).byModel ?? {})) {
      const row = shares.get(m) ?? { agents: [], calls: 0, tokens: 0, cost: 0 };
      row.agents.push(agentName(a.agentId)); row.calls += sh.calls; row.tokens += sh.tokens;
      row.cost = row.cost === null || sh.costUsd === null ? null : row.cost + sh.costUsd;
      shares.set(m, row);
    }
  }
  const roles = Array.isArray(run.roles) ? run.roles as { role: string; model: string; via?: string }[] : [];
  const viaOf = (m: string) => roles.find((r) => r.model === m)?.via ?? (run.via as Record<string, string> | undefined)?.[m.split(":")[0]] ?? "";
  const modelsHtml = shares.size || roles.length ? `
<h2>Models at work</h2>
${roles.length ? `<p>${roles.map((r) => `<b>${esc(r.role)}</b>: <code>${esc(r.model.replace(/^[a-z]+:/, ""))}</code>${r.via ? ` via ${esc(r.via)}` : ""}`).join("<br>")}</p>` : ""}
${shares.size ? `<div class="scroll"><table><thead><tr><th>Model</th><th>Through</th><th>What it did</th><th>Calls</th><th>Tokens</th><th>Cost</th></tr></thead>
<tbody>${[...shares].sort((a, b) => b[1].calls - a[1].calls).map(([m, r]) => `<tr><td><code>${esc(m.replace(/^[a-z]+:/, ""))}</code></td><td>${esc(viaOf(m))}</td><td>${esc([...new Set(r.agents)].join(", "))}</td><td>${r.calls}</td><td>${tokens(r.tokens)}</td><td>${r.cost === null ? "not priced" : money(r.cost)}</td></tr>`).join("")}</tbody></table></div>` : ""}` : "";

  // ----- time saved, measured (the last section of every report) -----
  const projectRoot = join(dir, "..", "..");
  const ts = (() => { try { return timeSaved(dir, existsSync(join(projectRoot, "tripwire.config.ts")) ? projectRoot : undefined); } catch { return null; } })();
  const timeHtml = ts && ts.rows.length ? `
<section class="timesaved" id="time-saved">
<h2>Time saved</h2>
<div class="tiles">${[
    ["Bugs found", String(ts.bugs), `${ts.findings} finding${ts.findings === 1 ? "" : "s"} in all`],
    ["By hand", hoursText(ts.handMinutes), "a tester's estimated time for the same checks"],
    ["Tripwire took", ts.tripwireMinutes !== null ? hoursText(ts.tripwireMinutes) : "n/a", ts.faster ? `${ts.faster}x faster` : ""],
    ["Gemini cost", ts.geminiUsd !== null ? money(ts.geminiUsd) : "n/a", ts.totalUsd !== null && ts.geminiUsd !== null && Math.abs(ts.totalUsd - ts.geminiUsd) > 0.0001 ? `${money(ts.totalUsd)} with other models` : ts.geminiUsd === null ? "no Gemini calls recorded" : "the whole run"],
  ].map(([k, v, s]) => `<div class="tile"><small>${esc(k)}</small><b>${esc(v)}</b><span>${esc(s)}</span></div>`).join("")}</div>
<div class="scroll"><table><thead><tr><th>Check</th><th>What is counted</th><th>Count</th><th>Minutes each</th><th>By hand</th></tr></thead>
<tbody>${ts.rows.map((r) => `<tr><td>${esc(r.key)}</td><td>${esc(r.counted)}</td><td>${r.count}</td><td>${r.each}</td><td>${esc(hoursText(r.minutes))}</td></tr>`).join("")}</tbody></table></div>
<p class="muted">Minutes per check come from <code>${esc(ts.source)}</code>, a written estimate anyone can read and change. Counts come from this run's own step log, evidence and board.${ts.notes.map((n) => ` ${esc(n)}`).join("")}</p>
</section>` : "";

  const changeHtml = pr && change ? (() => {
    const s = change.summary, plan = change.plan;
    const areas = (change.impact?.changedAreas ?? []).filter((a) => !a.noise);
    return `
<h2>What changed</h2>
<p>${s.files.length} file${s.files.length === 1 ? "" : "s"}, +${s.additions} / -${s.deletions}${pr.headSha && pr.baseSha ? ` (<code>${esc(pr.baseSha.slice(0, 7))}</code> to <code>${esc(pr.headSha.slice(0, 7))}</code>)` : ""}. ${plan ? `Risk <b>${esc(plan.risk)}</b>: ${esc(plan.riskReason)}` : ""}</p>
<div class="change">
  <section><h4>Files</h4><div class="scroll"><table class="files"><thead><tr><th>File</th><th>Change</th><th>Lines</th><th>Kind</th></tr></thead><tbody>${s.files.slice(0, 60).map((f) => `<tr><td><code>${esc(f.oldPath ? `${f.oldPath} → ${f.path}` : f.path)}</code></td><td>${esc(f.status)}</td><td>${f.binary ? "binary" : `+${f.additions} / -${f.deletions}`}</td><td>${esc(f.class)}</td></tr>`).join("")}</tbody></table></div>${s.files.length > 60 ? `<p class="muted">and ${s.files.length - 60} more</p>` : ""}</section>
  <section><h4>What ran, and why</h4>${plan ? `<ul>${plan.agents.map((a) => `<li><b>${esc(agentName(a.type))}</b> on ${esc(a.scope.join("; "))}. <span class="muted">${esc(a.why)}</span></li>`).join("")}<li><b>Reviewer</b> for every bug${pr.baseUrl ? `, checked again on ${esc(baseName)} at <code>${esc(pr.baseUrl)}</code>` : ""}.</li></ul><p class="muted">Planned by ${plan.source === "code" ? "Tripwire's rules, with no model call" : plan.source === "change-impact" ? "the Change Impact agent" : "the fallback rule (every critical flow)"}. Nothing outside this plan could run.</p>` : "<p class=\"muted\">No plan was recorded.</p>"}</section>
</div>
${areas.length ? `<h4>What each change does</h4><div class="scroll"><table><thead><tr><th>File</th><th>Features</th><th>Risk</th><th>What changed</th></tr></thead><tbody>${areas.map((a) => `<tr><td><code>${esc(a.file)}</code></td><td>${esc((a.features ?? []).join(", "))}</td><td>${esc(a.risk)}</td><td>${esc(a.summary)}</td></tr>`).join("")}</tbody></table></div>` : ""}`;
  })() : "";

  const other = say("other");
  const otherHtml = other ? `<h2>Other notes</h2>${prose(other)}` : "";
  const risks = say("top risks");

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${esc(run.project || "Tripwire QA")} report · ${esc(run.id ?? "")}</title>
<style>${fonts()}\n${CSS}</style></head><body><main class="wrap">
${cover}
${summaryMd ? `<h2>Summary</h2>${prose(summaryMd)}` : ""}
${changeHtml}
${risks ? `<h2>Top risks</h2>${prose(risks)}` : ""}
${severity}
${table}
${actions}
${crowdSection}
${cards}
${cardsHtml}
${reviewHtml}
${dismissedHtml}
${obsHtml}
${covHtml}
${planHtml}
${qualityHtml}
${modelsHtml}
${teamHtml}
${otherHtml}
${timeHtml}
<p class="foot">Made by Tripwire QA from run ${esc(run.id ?? "")}. Every confirmed bug above was seen through a tool and carries evidence. Links open files from the run folder: keep this report next to its <code>evidence</code> folder.</p>
</main></body></html>`;
}

/** Writes report.html into the run folder (links relative to it) and returns its path. */
export function renderReport(dir: string, opts: Omit<ReportOptions, "linkBase" | "assetBase"> = {}): string {
  writeFileSync(join(dir, "report.html"), reportHtml(dir, opts));
  return join(dir, "report.html");
}
