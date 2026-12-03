// The Sinhala and Tamil check. Code finds what can be measured on the page: text left in English,
// text in the wrong script, text clipped by its box, and fonts that failed to load. Gemini then
// reads the page's text and a screenshot like a native speaker: wrong meanings, unnatural phrasing,
// text left untranslated that matters, and glyphs that do not render.
//
// langScan runs inside the page (page.evaluate), so it must not use anything from this module's scope.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { chatStructured, createProvider, DEFAULT_MODELS, googleIssues, type LLMProvider } from "../llm/index.ts";
import type { CostTracker } from "../cost.ts";
import { defineTool } from "./registry.ts";

export type LangCode = "si" | "ta";
export const LANG_NAME: Record<LangCode, string> = { si: "Sinhala", ta: "Tamil" };

export interface LangText { text: string; element: string; script: "si" | "ta" | "latin" | "mixed" | "other" }
export interface LangClip { text: string; element: string; side: string; visiblePct: number }
export interface LangScan {
  url: string; title: string; declaredLang: string; want: LangCode;
  texts: LangText[];
  /** Strings with only Latin letters (2+ letters), on a page meant to be in the target language. */
  latin: LangText[];
  /** Strings in the other Sri Lankan script (Tamil on a Sinhala page, or the reverse). */
  wrongScript: LangText[];
  clipped: LangClip[];
  fonts: { family: string; status: string }[];
  /** Fonts the page asks for that failed to load, and the elements in the target script that ask for them first. */
  fontProblems: { family: string; status: string; usedBy: string[] }[];
  share: { target: number; latin: number; other: number };
}

/** Collects the page's visible text with its script, clipping and fonts. Runs in the page. */
export function langScan(want: "si" | "ta"): LangScan {
  const SI = /[඀-෿]/, TA = /[஀-௿]/, LAT = /[A-Za-z]/;
  const scriptOf = (t: string): LangText["script"] => {
    const si = SI.test(t), ta = TA.test(t), lat = (t.match(/[A-Za-z]/g) ?? []).length >= 2;
    const n = [si, ta, lat].filter(Boolean).length;
    if (n > 1) return "mixed";
    return si ? "si" : ta ? "ta" : lat ? "latin" : "other";
  };
  const desc = (el: Element) => {
    const cls = typeof el.className === "string" ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 2) : [];
    return `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}${cls.length ? "." + cls.join(".") : ""}`;
  };
  const shown = (el: Element) => {
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) return false;
    if (el.closest("[aria-hidden=true], script, style, noscript, template")) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const texts: LangText[] = [];
  const clipped: LangClip[] = [];
  const firstFamily = new Map<string, string[]>();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const seen = new Set<string>();
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const raw = (n.textContent ?? "").replace(/\s+/g, " ").trim();
    const el = n.parentElement;
    if (!raw || !el || !shown(el)) continue;
    const script = scriptOf(raw);
    const element = desc(el);
    const key = `${element}|${raw}`;
    if (!seen.has(key)) { seen.add(key); texts.push({ text: raw.slice(0, 200), element, script }); }
    if (script === want || script === "mixed") {
      const fam = getComputedStyle(el).fontFamily.split(",")[0].trim().replace(/^["']|["']$/g, "");
      firstFamily.set(fam, [...(firstFamily.get(fam) ?? []), element]);
    }
    // Clipped: the text's own box runs past the nearest ancestor that hides its overflow.
    const range = document.createRange();
    range.selectNodeContents(n);
    const r = range.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    for (let p: Element | null = el; p && p !== document.body; p = p.parentElement) {
      const cs = getComputedStyle(p);
      const hides = (v: string) => v === "hidden" || v === "clip";
      if (!hides(cs.overflowX) && !hides(cs.overflowY) && !hides(cs.overflow)) continue;
      const b = p.getBoundingClientRect();
      const out: string[] = [];
      if (hides(cs.overflowX) || hides(cs.overflow)) { if (r.right > b.right + 1) out.push("right"); if (r.left < b.left - 1) out.push("left"); }
      if (hides(cs.overflowY) || hides(cs.overflow)) { if (r.bottom > b.bottom + 1) out.push("bottom"); if (r.top < b.top - 1) out.push("top"); }
      if (out.length) {
        const vw = Math.max(0, Math.min(r.right, b.right) - Math.max(r.left, b.left)), vh = Math.max(0, Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top));
        clipped.push({ text: raw.slice(0, 120), element: p === el ? element : `${element} inside ${desc(p)}`, side: out.join(" and "), visiblePct: Math.round((vw * vh) / (r.width * r.height) * 100) });
      }
      break;
    }
  }
  const fonts: { family: string; status: string }[] = [];
  document.fonts.forEach((f) => fonts.push({ family: f.family.replace(/^["']|["']$/g, ""), status: f.status }));
  const fontProblems = [...firstFamily.entries()].flatMap(([family, usedBy]) => {
    const faces = fonts.filter((f) => f.family === family);
    if (!faces.length || faces.some((f) => f.status === "loaded")) return [];
    return [{ family, status: faces.map((f) => f.status).join(", "), usedBy: [...new Set(usedBy)].slice(0, 8) }];
  });
  const other = want === "si" ? "ta" : "si";
  const count = (s: string) => texts.filter((t) => t.script === s).length;
  return {
    url: location.href, title: document.title, declaredLang: document.documentElement.lang, want,
    texts: texts.slice(0, 400),
    latin: texts.filter((t) => t.script === "latin" && LAT.test(t.text)),
    wrongScript: texts.filter((t) => t.script === other),
    clipped, fonts, fontProblems,
    share: { target: count(want), latin: count("latin"), other: count(other) },
  };
}

// ---------- Gemini, as a native-speaker reviewer ----------

export const LangIssue = z.object({
  kind: z.enum(["untranslated", "wrong-meaning", "unnatural", "wrong-language", "rendering", "cut-off"]),
  text: z.string().describe("the exact text on the page"),
  element: z.string().optional().describe("the element it sits in, copied from the list when known"),
  why: z.string().describe("what is wrong, in plain English, one or two sentences"),
  suggestion: z.string().optional().describe("the correct text in the target language, if there is one"),
  severity: z.enum(["Critical", "High", "Medium", "Low"]),
});
export const LangJudgeOutput = z.object({
  issues: z.array(LangIssue).default([]),
  summary: z.string().describe("one or two sentences on the page's language quality"),
});
export type LangJudgeT = z.infer<typeof LangJudgeOutput>;

const judgeSystem = (lang: LangCode) => [
  `You are a native ${LANG_NAME[lang]} speaker from Sri Lanka reviewing a website's ${LANG_NAME[lang]} version before release.`,
  "You get the page's visible text (each string with the element it sits in), optionally the English page it was translated from, and a screenshot.",
  "Report only real problems a Sri Lankan user would notice:",
  `- untranslated: English (or other) text that should be in ${LANG_NAME[lang]} and is not. Brand names, prices, email addresses and the language switcher itself are fine.`,
  "- wrong-meaning: a translation that says something different from what the site means (a word with the wrong sense for this context).",
  "- unnatural: understandable but clearly machine-like or awkward phrasing a native speaker would not write.",
  `- wrong-language: text in the wrong language or script, such as ${lang === "si" ? "Tamil" : "Sinhala"} on this page.`,
  "- rendering: in the screenshot, letters that do not render (empty boxes, broken or detached vowel signs), or text drawn in an obviously wrong font.",
  "- cut-off: in the screenshot, text visibly clipped by its box.",
  "Use the site's topic to judge meaning. Quote the exact text. Give the correct text when there is one. Do not report style preferences. An empty list is a good answer for a good page.",
].join("\n");

/** The Gemini model that judges the language, or null when Gemini is not set up. */
export function langJudgeProvider(env = process.env): LLMProvider | null {
  return googleIssues(env).length ? null : createProvider({ provider: "google", model: DEFAULT_MODELS.google.strong });
}

export async function judgeLanguage(provider: LLMProvider, scan: LangScan, opts: { screenshot?: string; english?: string[]; cost?: CostTracker; agentId?: string } = {}): Promise<LangJudgeT> {
  const lines = scan.texts.map((t) => `[${t.element}] ${t.text}`).join("\n").slice(0, 24_000);
  const content = [
    `Page: ${scan.url}`, `Title: ${scan.title}`, `Declared language: ${scan.declaredLang || "(none)"}`, `This page should be in ${LANG_NAME[scan.want]}.`,
    "", "Visible text:", lines,
    ...(opts.english?.length ? ["", "The English page it was translated from:", opts.english.join("\n").slice(0, 12_000)] : []),
  ].join("\n");
  const images = opts.screenshot ? [{ mediaType: "image/png" as const, base64: readFileSync(opts.screenshot).toString("base64") }] : undefined;
  const { data, responses } = await chatStructured(provider, { system: judgeSystem(scan.want), messages: [{ role: "user", content, ...(images ? { images } : {}) }], maxTokens: 8000 }, LangJudgeOutput);
  for (const r of responses) opts.cost?.add(opts.agentId ?? "language-judge", r.provider, r.model, r.usage);
  return data;
}

/** The tool's answer: what code measured, what Gemini read, and the evidence saved. */
export interface LangCheckResult {
  url: string; lang: LangCode; declaredLang: string; share: LangScan["share"];
  measured: { untranslated: LangText[]; wrongScript: LangText[]; clipped: LangClip[]; fontProblems: LangScan["fontProblems"] };
  judged: LangJudgeT | { skipped: string };
  saved: string[];
}

export function writeLangEvidence(runDir: string | undefined, label: string, result: Omit<LangCheckResult, "saved">, scan: LangScan): string | undefined {
  if (!runDir) return undefined;
  mkdirSync(join(runDir, "evidence"), { recursive: true });
  const rel = `evidence/${label.replace(/[^\w.-]+/g, "-")}.lang.json`;
  writeFileSync(join(runDir, rel), JSON.stringify({ ...result, texts: scan.texts, fonts: scan.fonts }, null, 2));
  return rel;
}

/** Shapes a scan plus Gemini's reading into the tool's answer. */
export function langResult(scan: LangScan, judged: LangCheckResult["judged"]): Omit<LangCheckResult, "saved"> {
  return {
    url: scan.url, lang: scan.want, declaredLang: scan.declaredLang, share: scan.share,
    measured: { untranslated: scan.latin, wrongScript: scan.wrongScript, clipped: scan.clipped, fontProblems: scan.fontProblems },
    judged,
  };
}

// ---------- the App mode tool ----------

export const langTools = [
  defineTool({
    name: "lang.check",
    description: "Sinhala or Tamil check of the page open now. Code measures text left in English, text in the wrong script, text clipped by its box and fonts that failed to load; Gemini then reads the text and a screenshot like a native speaker (wrong meanings, unnatural phrasing, letters that do not render). Pass compareUrl (the English version of the same page) so Gemini can check the translation. Saves the screenshot and the results as evidence.",
    schema: z.object({
      lang: z.enum(["si", "ta"]).describe("si for Sinhala, ta for Tamil"),
      label: z.string().describe("evidence name, e.g. lang-home-si"),
      compareUrl: z.string().optional().describe("the English version of this page, for checking the translation"),
    }),
    run: async (i, ctx) => {
      const page = ctx.browser.requirePage();
      await page.evaluate(() => document.fonts.ready.then(() => true)).catch(() => true);
      const scan = await page.evaluate(langScan, i.lang);
      const shot = await ctx.browser.screenshot(`${i.label}`, true);
      let english: string[] | undefined;
      if (i.compareUrl) {
        const abs = new URL(i.compareUrl, page.url()).href;
        ctx.guard.url(abs);
        const other = await page.context().newPage();
        try {
          await other.goto(abs, { waitUntil: "domcontentloaded", timeout: 20_000 });
          english = (await other.evaluate(() => document.body.innerText)).split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 300);
        } finally { await other.close(); }
      }
      const judge = ctx.langJudge === undefined ? langJudgeProvider() : ctx.langJudge;
      let judged: LangCheckResult["judged"];
      if (!judge) judged = { skipped: "Gemini is not set up (GEMINI_API_KEY or Vertex AI), so only the measured checks ran. Judge meaning and naturalness from the text yourself, and mark those findings needs_review." };
      else {
        try { judged = await judgeLanguage(judge, scan, { screenshot: join(ctx.runDir, shot), english, cost: ctx.cost, agentId: ctx.agentId }); }
        catch (e) { judged = { skipped: `The language judge did not answer: ${(e as Error).message.slice(0, 200)}` }; }
      }
      const result = langResult(scan, judged);
      const json = writeLangEvidence(ctx.runDir, `${ctx.agentId}-${i.label}`, result, scan);
      return { ...result, saved: [shot, ...(json ? [json] : [])] };
    },
  }),
];
