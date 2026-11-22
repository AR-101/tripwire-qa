"use client";
// A small, safe Markdown renderer for the files Tripwire writes itself (report.md, bug
// reports, playbooks). It covers headings, paragraphs with line breaks, lists, tables,
// quotes, code blocks, bold, italics, inline code and links. Everything renders as React
// text; nothing is injected as HTML, and only http(s) or relative links are followed.
// With a runId, evidence/... and bugs/... paths become links to the run's files.
import * as React from "react";
import { cn, fileUrl } from "@/lib/utils";

type Block =
  | { t: "h"; level: number; text: string }
  | { t: "p"; lines: string[] }
  | { t: "ul"; items: string[] }
  | { t: "ol"; items: string[]; start: number }
  | { t: "table"; head: string[]; rows: string[][] }
  | { t: "code"; text: string }
  | { t: "quote"; lines: string[] }
  | { t: "hr" };

const UL = /^\s*[-*+]\s+(.*)$/;
const OL = /^\s*(\d+)[.)]\s+(.*)$/;
const H = /^(#{1,4})\s+(.*)$/;
const TABLE = /^\s*\|/;
const FENCE = /^\s*```/;
const HR = /^\s*(-{3,}|\*{3,}|_{3,})\s*$/;
const QUOTE = /^\s*>\s?(.*)$/;

const cellsOf = (l: string) => l.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
const isSeparator = (l: string) => cellsOf(l).every((c) => /^:?-{2,}:?$/.test(c));

function parse(md: string): Block[] {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const out: Block[] = [];
  let i = 0;
  const startsBlock = (l: string) => H.test(l) || UL.test(l) || OL.test(l) || TABLE.test(l) || FENCE.test(l) || HR.test(l) || QUOTE.test(l);
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    if (FENCE.test(line)) {
      const buf: string[] = [];
      i++;
      while (i < lines.length && !FENCE.test(lines[i])) buf.push(lines[i++]);
      i++;
      out.push({ t: "code", text: buf.join("\n") });
      continue;
    }
    const h = H.exec(line);
    if (h) { out.push({ t: "h", level: h[1].length, text: h[2].trim() }); i++; continue; }
    if (HR.test(line)) { out.push({ t: "hr" }); i++; continue; }
    if (TABLE.test(line)) {
      const rows: string[] = [];
      while (i < lines.length && TABLE.test(lines[i])) rows.push(lines[i++]);
      const body = rows.filter((r) => !isSeparator(r));
      const [head, ...rest] = body.map(cellsOf);
      if (head) out.push({ t: "table", head, rows: rest });
      continue;
    }
    if (QUOTE.test(line)) {
      const buf: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i])) buf.push(QUOTE.exec(lines[i++])![1]);
      out.push({ t: "quote", lines: buf });
      continue;
    }
    if (UL.test(line) || OL.test(line)) {
      const ordered = OL.test(line);
      const items: string[] = [];
      const start = ordered ? Number(OL.exec(line)![1]) : 1;
      while (i < lines.length) {
        const l = lines[i];
        const m = ordered ? OL.exec(l) : UL.exec(l);
        if (m) { items.push((ordered ? m[2] : m[1]).trim()); i++; continue; }
        // an indented line continues the item above it
        if (l.trim() && /^\s{2,}/.test(l) && items.length && !startsBlock(l)) { items[items.length - 1] += ` ${l.trim()}`; i++; continue; }
        break;
      }
      out.push(ordered ? { t: "ol", items, start } : { t: "ul", items });
      continue;
    }
    const buf: string[] = [];
    while (i < lines.length && lines[i].trim() && !startsBlock(lines[i])) buf.push(lines[i++].trim());
    out.push({ t: "p", lines: buf });
  }
  return out;
}

const INLINE = /(`[^`]+`)|(\*\*[^*]+?\*\*)|(\[[^\]]+\]\([^)\s]+\))|(https?:\/\/[^\s)<>"]+)|((?:evidence|bugs)\/[\w.@%-]+\.[a-z0-9]{2,5})|(\*[^*\s][^*]*?\*)/gi;

function safeHref(href: string) {
  if (/^https?:\/\//i.test(href)) return { href, external: true };
  if (/^[/#]/.test(href) || !/^[a-z][a-z0-9+.-]*:/i.test(href)) return { href, external: false };
  return null;
}

function Inline({ text, runId }: { text: string; runId?: string }) {
  const parts: React.ReactNode[] = [];
  let last = 0;
  let k = 0;
  for (const m of text.matchAll(INLINE)) {
    const at = m.index ?? 0;
    if (at > last) parts.push(text.slice(last, at));
    const [whole, code, bold, link, url, path, em] = m;
    if (code) parts.push(<code key={k++} className="rounded-[5px] border border-border bg-secondary px-1 py-px font-code text-[0.88em]">{code.slice(1, -1)}</code>);
    else if (bold) parts.push(<strong key={k++} className="font-semibold text-foreground">{bold.slice(2, -2)}</strong>);
    else if (em) parts.push(<em key={k++}>{em.slice(1, -1)}</em>);
    else if (link) {
      const lm = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(link)!;
      const safe = safeHref(lm[2]);
      parts.push(safe ? <a key={k++} href={safe.href} target={safe.external ? "_blank" : undefined} rel={safe.external ? "noreferrer noopener" : undefined} className="text-accent-text underline-offset-2 hover:underline">{lm[1]}</a> : lm[1]);
    } else if (url) {
      const clean = url.replace(/[.,;:]+$/, "");
      parts.push(<a key={k++} href={clean} target="_blank" rel="noreferrer noopener" className="text-accent-text underline-offset-2 hover:underline">{clean}</a>);
      if (clean.length < url.length) parts.push(url.slice(clean.length));
    } else if (path) {
      parts.push(runId
        ? <a key={k++} href={fileUrl(runId, path)} target="_blank" rel="noreferrer" className="font-code text-[0.9em] text-accent-text underline-offset-2 hover:underline">{path}</a>
        : <code key={k++} className="font-code text-[0.9em]">{path}</code>);
    } else parts.push(whole);
    last = at + whole.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}

export function Markdown({ text, runId, className, compact }: { text: string; runId?: string; className?: string; compact?: boolean }) {
  const blocks = React.useMemo(() => parse(text), [text]);
  return (
    <div className={cn("space-y-3 text-[13.5px] leading-relaxed text-foreground/90", compact && "space-y-2 text-[13px]", className)}>
      {blocks.map((b, i) => {
        switch (b.t) {
          case "h": {
            const cls = b.level === 1 ? "font-display text-[20px] font-semibold text-foreground" : b.level === 2 ? "pt-2 font-display text-[16px] font-semibold text-foreground" : "pt-1 text-[14px] font-semibold text-foreground";
            const Tag = (`h${Math.min(6, b.level + 1)}`) as "h2";
            return <Tag key={i} className={cls}><Inline text={b.text} runId={runId} /></Tag>;
          }
          case "p":
            return <p key={i}>{b.lines.map((l, j) => <React.Fragment key={j}>{j ? <br /> : null}<Inline text={l} runId={runId} /></React.Fragment>)}</p>;
          case "ul":
            return <ul key={i} className="list-disc space-y-1 pl-5 marker:text-muted-foreground">{b.items.map((it, j) => <li key={j}><Inline text={it} runId={runId} /></li>)}</ul>;
          case "ol":
            return <ol key={i} start={b.start} className="list-decimal space-y-1 pl-5 marker:text-muted-foreground">{b.items.map((it, j) => <li key={j}><Inline text={it} runId={runId} /></li>)}</ol>;
          case "table":
            return (
              <div key={i} className="overflow-x-auto rounded-[10px] border border-border">
                <table className="w-full border-collapse text-[12.5px]">
                  <thead><tr className="bg-secondary/60">{b.head.map((c, j) => <th key={j} className="px-3 py-1.5 text-left font-semibold">{<Inline text={c} runId={runId} />}</th>)}</tr></thead>
                  <tbody>{b.rows.map((r, j) => <tr key={j} className="border-t border-border">{b.head.map((_, c) => <td key={c} className={cn("px-3 py-1.5 align-top", /^\S{1,12}$/.test((r[c] ?? "").trim()) && "whitespace-nowrap")}><Inline text={r[c] ?? ""} runId={runId} /></td>)}</tr>)}</tbody>
                </table>
              </div>
            );
          case "code":
            return <pre key={i} className="overflow-x-auto rounded-[10px] border border-border bg-secondary/60 p-3 font-code text-[12px] leading-relaxed">{b.text}</pre>;
          case "quote":
            return <blockquote key={i} className="border-l-2 border-primary/60 pl-3 text-muted-foreground">{b.lines.map((l, j) => <React.Fragment key={j}>{j ? <br /> : null}<Inline text={l} runId={runId} /></React.Fragment>)}</blockquote>;
          case "hr":
            return <hr key={i} className="border-border" />;
        }
      })}
    </div>
  );
}

/** The text under one "## Heading" of a Markdown file, up to the next heading of that level or higher. */
export function section(md: string, heading: string): string | null {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const start = lines.findIndex((l) => new RegExp(`^#{1,3}\\s+${heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`, "i").test(l));
  if (start < 0) return null;
  const level = /^(#+)/.exec(lines[start])![1].length;
  const end = lines.findIndex((l, i) => i > start && new RegExp(`^#{1,${level}}\\s`).test(l));
  return lines.slice(start + 1, end < 0 ? undefined : end).join("\n").trim() || null;
}
