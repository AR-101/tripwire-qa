// SARIF 2.1.0, the format security scanners share (0security, Semgrep, ZAP, Nuclei, CodeQL, gitleaks
// and others). Tripwire reads it so any scanner's results can join the board, and writes it so its
// own security findings can go to GitHub code scanning. Nothing in a SARIF file is run.
import type { AgentFileFinding, Severity } from "./agentfiles.ts";

export interface SarifFinding {
  tool: string;
  rule: string;
  severity: Severity;
  title: string;
  detail: string;
  /** A file path (code findings) or an address (findings from a scanner that tested a running site). */
  where?: string;
  line?: number;
  fix?: string;
  helpUri?: string;
}

const isRecord = (v: unknown): v is Record<string, any> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string | undefined => (isRecord(v) && typeof v.text === "string" ? v.text : isRecord(v) && typeof v.markdown === "string" ? v.markdown : undefined);
const oneLine = (s: string, max = 140) => s.replace(/\s+/g, " ").trim().slice(0, max);

/** Turns a scanner's severity, in whichever of the usual places it put it, into Tripwire's four levels. */
export function sarifSeverity(result: Record<string, any>, rule?: Record<string, any>): Severity {
  for (const props of [result.properties, rule?.properties]) {
    if (!isRecord(props)) continue;
    const n = Number(props["security-severity"]);
    if (props["security-severity"] !== undefined && Number.isFinite(n)) return n >= 9 ? "Critical" : n >= 7 ? "High" : n >= 4 ? "Medium" : "Low";
    const named = [props.severity, props.risk, props.impact, ...(Array.isArray(props.tags) ? props.tags : [])].map((s) => String(s ?? "").toLowerCase());
    for (const [word, sev] of [["critical", "Critical"], ["high", "High"], ["medium", "Medium"], ["moderate", "Medium"], ["low", "Low"]] as const) if (named.includes(word)) return sev;
  }
  const level = result.level ?? rule?.defaultConfiguration?.level ?? "warning";
  return level === "error" ? "High" : level === "warning" ? "Medium" : "Low";
}

/** Reads every result of every run. Throws, in plain words, on a file that is not SARIF. */
export function readSarif(raw: string): SarifFinding[] {
  let doc: unknown;
  try { doc = JSON.parse(raw.replace(/^﻿/, "")); } catch { throw new Error("That file is not JSON, so it is not a SARIF file."); }
  if (!isRecord(doc) || !Array.isArray(doc.runs)) throw new Error("That file has no \"runs\", so it is not a SARIF file.");
  const out: SarifFinding[] = [];
  for (const run of doc.runs) {
    if (!isRecord(run)) continue;
    const driver = isRecord(run.tool?.driver) ? run.tool.driver : {};
    const tool = typeof driver.name === "string" ? driver.name : "scanner";
    const rules: Record<string, any>[] = Array.isArray(driver.rules) ? driver.rules.filter(isRecord) : [];
    for (const ext of Array.isArray(run.tool?.extensions) ? run.tool.extensions : []) if (Array.isArray(ext?.rules)) rules.push(...ext.rules.filter(isRecord));
    for (const r of Array.isArray(run.results) ? run.results : []) {
      if (!isRecord(r)) continue;
      if (r.suppressions?.length || r.baselineState === "absent" || r.kind === "pass" || r.kind === "notApplicable") continue;
      const rule = (typeof r.ruleIndex === "number" ? rules[r.ruleIndex] : undefined) ?? rules.find((x) => x.id === r.ruleId);
      const ruleId = String(r.ruleId ?? rule?.id ?? "unknown");
      const loc = Array.isArray(r.locations) ? r.locations[0] : undefined;
      const phys = isRecord(loc?.physicalLocation) ? loc.physicalLocation : undefined;
      let where: string | undefined = phys?.artifactLocation?.uri;
      if (typeof where === "string" && /^file:\/\//i.test(where)) where = decodeURIComponent(where.replace(/^file:\/\/\/?/i, ""));
      // A web finding: the address may be in the web request or the properties instead.
      const url = r.webRequest?.target ?? r.properties?.url ?? r.properties?.["matched-at"] ?? loc?.logicalLocations?.find?.((l: any) => /^https?:/.test(l?.fullyQualifiedName ?? ""))?.fullyQualifiedName;
      if (typeof url === "string" && (!where || !/^https?:/.test(where))) where = url;
      if (typeof where === "string") where = where.replace(/(https?:\/\/)[^/@\s]*@/i, "$1");   // never keep credentials from an address
      const line = typeof phys?.region?.startLine === "number" ? phys.region.startLine : undefined;
      const message = text(r.message) ?? text(rule?.shortDescription) ?? ruleId;
      const title = oneLine(text(rule?.shortDescription) && text(rule?.shortDescription) !== message ? `${text(rule?.shortDescription)}` : message, 120);
      out.push({
        tool, rule: ruleId, severity: sarifSeverity(r, rule), title: title.length >= 5 ? title : `${tool}: ${ruleId}`,
        detail: oneLine(message, 600), where, line,
        fix: text(rule?.help) ? oneLine(text(rule?.help)!, 400) : undefined,
        helpUri: typeof rule?.helpUri === "string" ? rule.helpUri : undefined,
      });
    }
  }
  return out;
}

const LEVEL: Record<Severity, string> = { Critical: "error", High: "error", Medium: "warning", Low: "note" };
const SCORE: Record<Severity, string> = { Critical: "9.5", High: "8.0", Medium: "5.5", Low: "2.0" };

/** Tripwire's AI tool findings as SARIF 2.1.0, for GitHub code scanning and other viewers. */
export function writeSarif(findings: AgentFileFinding[], version: string): string {
  const ids = [...new Set(findings.map((f) => f.rule))];
  return JSON.stringify({
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [{
      tool: { driver: { name: "Tripwire QA", version, informationUri: "https://github.com/AR-101/tripwire-qa", rules: ids.map((id) => ({ id: `ai-tool/${id}`, shortDescription: { text: findings.find((f) => f.rule === id)!.title.replace(/ in .*$/, "") } })) } },
      results: findings.map((f) => ({
        ruleId: `ai-tool/${f.rule}`, ruleIndex: ids.indexOf(f.rule), level: LEVEL[f.severity],
        message: { text: `${f.title}. ${f.detail} Fix: ${f.fix}` },
        locations: [{ physicalLocation: { artifactLocation: { uri: f.file }, ...(f.line ? { region: { startLine: f.line } } : {}) } }],
        properties: { "security-severity": SCORE[f.severity], ...(f.heuristic ? { heuristic: true } : {}) },
      })),
    }],
  }, null, 2);
}
