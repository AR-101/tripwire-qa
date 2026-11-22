// PDF export: the HTML report printed by Playwright's Chromium (already installed for the agents,
// so no extra download). A4, light, page numbers in the footer, bookmarks from the headings.
//
// Links in the PDF point at the run's files. Two flavours:
// - "relative" (report.pdf in the run folder and in the handoff pack): links like ./evidence/x.png,
//   which PDF viewers resolve next to the PDF itself, so they keep working wherever the folder goes.
//   Chromium always writes absolute links, so the page is printed with a placeholder origin that
//   is then swapped for "./" in the file, padded with spaces so every byte offset stays valid.
// - an absolute base, e.g. the dashboard's file URL for this run (the dashboard's Download PDF).
import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { reportHtml, type ReportOptions } from "./report.ts";

/** Placeholder origin for relative links; never contacted (the .invalid TLD cannot resolve). */
export const REL_BASE = "https://tripwire.invalid/rel/";

/**
 * Turns the placeholder links into relative ones without moving a single byte: each string
 * shrinks and is followed by spaces, which PDF syntax ignores between tokens.
 */
export function relativizePdfLinks(pdf: Buffer): { pdf: Buffer; links: number } {
  const text = pdf.toString("latin1");
  let links = 0;
  const prefix = `(${REL_BASE}`.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  const out = text.replace(new RegExp(`${prefix}([^()\\\\]*)\\)`, "g"), (m, rest: string) => {
    links++;
    const short = `(./${rest})`;
    return short + " ".repeat(m.length - short.length);
  });
  return { pdf: Buffer.from(out, "latin1"), links };
}

export const countPages = (pdf: Buffer) => (pdf.toString("latin1").match(/\/Type\s*\/Page(?![a-z])/g) ?? []).length;

export interface PdfOptions extends Omit<ReportOptions, "linkBase" | "assetBase"> {
  /** Where to write it. Default: <run>/report.pdf */
  out?: string;
  /** "relative" (default) or an absolute URL prefix for links to run files. */
  links?: "relative" | string;
}

const footer = (left: string) => `<div style="width:100%;font:7.5px 'Segoe UI',Arial,sans-serif;color:#5E6675;padding:0 12mm;display:flex;justify-content:space-between"><span>${left.replace(/[<>&"]/g, "")}</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`;

/** Prints the run's report to PDF. Returns the file, its page count and how many links it has. */
export async function exportPdf(dir: string, opts: PdfOptions = {}): Promise<{ file: string; pages: number; links: number; bytes: number }> {
  const out = opts.out ?? join(dir, "report.pdf");
  const relative = !opts.links || opts.links === "relative";
  // The page is written into the run folder so its images and fonts load by relative path.
  const html = reportHtml(dir, { feedback: opts.feedback, clips: opts.clips, linkBase: relative ? REL_BASE : opts.links, assetBase: "" });
  const page = join(dir, `.report-print-${process.pid}-${Date.now()}.html`);
  writeFileSync(page, html);
  const run = (() => { try { return JSON.parse(readFileSync(join(dir, "run.json"), "utf8")) as { id?: string; project?: string }; } catch { return {}; } })();
  const browser = await chromium.launch({ headless: true });
  try {
    const ctx = await browser.newContext({ colorScheme: "light", reducedMotion: "reduce" });
    const tab = await ctx.newPage();
    // Only the run folder's own files: report text quotes the site under test, and nothing in it may fetch.
    await tab.route(/^(?!file:|data:)/i, (r) => r.abort());
    await tab.goto(pathToFileURL(page).href, { waitUntil: "load", timeout: 120_000 });
    await tab.evaluate(async () => { await document.fonts.ready; });
    let pdf = await tab.pdf({
      format: "A4", printBackground: true, preferCSSPageSize: true, outline: true, tagged: true,
      displayHeaderFooter: true, headerTemplate: "<div></div>",
      footerTemplate: footer(`Tripwire QA · ${run.project ?? "QA report"} · run ${run.id ?? ""}`),
      margin: { top: "14mm", bottom: "16mm", left: "12mm", right: "12mm" },
    });
    let links = (pdf.toString("latin1").match(/\/URI\s*\(/g) ?? []).length;
    if (relative) ({ pdf, links } = relativizePdfLinks(pdf));
    const tmp = `${out}.${process.pid}.tmp`;
    writeFileSync(tmp, pdf);
    renameSync(tmp, out);
    return { file: out, pages: countPages(pdf), links, bytes: pdf.length };
  } finally {
    await browser.close().catch(() => {});
    try { if (existsSync(page)) unlinkSync(page); } catch { /* best effort */ }
  }
}
