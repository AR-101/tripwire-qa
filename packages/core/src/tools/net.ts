// HTTP and discovery tools: api.request, crawl.sitemap, perf.lighthouse.
// The same functions back the `tripwire http|crawl|lighthouse` CLI commands.
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { z } from "zod";
import type { Guard, RateLimiter } from "../safety.ts";
import { defineTool } from "./registry.ts";
import { hostResolverRules } from "./browser.ts";

const KEEP_HEADERS = /content-type|location|set-cookie|cache-control|strict-transport|content-security|x-frame|x-content-type|referrer-policy|permissions-policy|access-control/;

export async function apiRequest(
  deps: { guard: Guard; rate: RateLimiter; signal?: AbortSignal },
  req: { method: string; url: string; headers?: Record<string, string>; body?: unknown },
) {
  const m = req.method.toUpperCase();
  const env = deps.guard.apiMethod(req.url, m);
  await deps.rate.take(req.url, deps.guard.ratePerSecond(env), deps.signal);
  const headers: Record<string, string> = Object.fromEntries(Object.entries(req.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const body = req.body === undefined ? undefined : typeof req.body === "string" ? req.body : JSON.stringify(req.body);
  if (body && !headers["content-type"]) headers["content-type"] = "application/json";
  const t0 = performance.now();
  const res = await fetch(req.url, { method: m, headers, body, redirect: "manual", signal: deps.signal });
  const ms = Math.round(performance.now() - t0);
  const text = await res.text();
  let parsed: unknown = text;
  try { parsed = JSON.parse(text); } catch {}
  return {
    request: { method: m, url: req.url, headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, /cookie|authorization|token/.test(k) ? "[redacted]" : v])), body: body ? "[sent]" : undefined },
    status: res.status,
    ms,
    headers: Object.fromEntries([...res.headers].filter(([k]) => KEEP_HEADERS.test(k)).map(([k, v]) => [k, k === "set-cookie" ? v.replace(/=([^;]+)/, "=[redacted]") : v])),
    body: typeof parsed === "string" ? parsed.slice(0, 4000) : parsed,
  };
}

export async function crawlSite(deps: { guard: Guard; rate: RateLimiter; signal?: AbortSignal }, start: string, depth = 2, max = 60, cookie?: string) {
  const env = deps.guard.url(start);
  const seen = new Map<string, { status: number; title: string; forms: number; inputs: string[]; depth: number }>();
  let frontier = [new URL(start).href];
  for (let d = 0; d <= depth && frontier.length; d++) {
    const next: string[] = [];
    for (const url of frontier) {
      if (seen.has(url) || seen.size >= max || !deps.guard.isAllowed(url)) continue;
      await deps.rate.take(url, deps.guard.ratePerSecond(env), deps.signal);
      const res = await fetch(url, { redirect: "follow", headers: cookie ? { cookie } : {}, signal: deps.signal });
      const html = (res.headers.get("content-type") ?? "").includes("html") ? await res.text() : "";
      const title = html.match(/<title>([^<]*)<\/title>/i)?.[1]?.trim() ?? "";
      const inputs = [...html.matchAll(/<input[^>]*name="([^"]+)"[^>]*>/gi)].map((x) => x[1]);
      seen.set(url, { status: res.status, title, forms: (html.match(/<form/gi) ?? []).length, inputs, depth: d });
      for (const a of html.matchAll(/href="([^"#]+)"/gi)) {
        try {
          const u = new URL(a[1], url);
          u.hash = "";
          if (deps.guard.isAllowed(u.href) && !/\.(css|js|svg|png|jpe?g|ico|webp|woff2?)$/i.test(u.pathname)) next.push(u.href);
        } catch {}
      }
    }
    frontier = next;
  }
  return [...seen.entries()].map(([url, v]) => ({ route: new URL(url).pathname + new URL(url).search, ...v }));
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.listen(0, "127.0.0.1", () => {
      const port = (srv.address() as { port: number }).port;
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

/**
 * Lighthouse audit in a Playwright-launched Chromium. Every host outside the
 * allowlist fails to resolve, so third-party scripts are not fetched (the report
 * notes this: the score reflects the allowed origins only).
 */
export async function lighthouseAudit(
  deps: { guard: Guard; signal?: AbortSignal },
  url: string,
  opts: { formFactor?: "mobile" | "desktop"; outDir?: string; label?: string } = {},
) {
  deps.guard.url(url);
  const { chromium } = await import("playwright");
  const { default: lighthouse } = await import("lighthouse");
  const port = await freePort();
  const browser = await chromium.launch({ headless: true, args: [`--remote-debugging-port=${port}`, hostResolverRules(deps.guard.cfg.targets.map((t) => t.url))] });
  const stop = () => browser.close().catch(() => {});
  deps.signal?.addEventListener("abort", stop, { once: true });
  try {
    const config = opts.formFactor === "desktop" ? (await import("lighthouse/core/config/desktop-config.js")).default : undefined;
    const result = await lighthouse(url, { port, output: "html", logLevel: "error", onlyCategories: ["performance", "accessibility", "best-practices", "seo"] }, config);
    if (!result) throw new Error("Lighthouse returned no result");
    const lhr = result.lhr;
    if (lhr.runtimeError) throw new Error(`Lighthouse: ${lhr.runtimeError.message}`);
    let saved: string | undefined;
    if (opts.outDir) {
      const label = (opts.label ?? `lighthouse-${new URL(url).pathname.replace(/\W+/g, "-").replace(/^-|-$/g, "") || "home"}`).replace(/[^\w.-]+/g, "-");
      mkdirSync(join(opts.outDir, "evidence"), { recursive: true });
      saved = `evidence/${label}-${opts.formFactor ?? "mobile"}.lighthouse.html`;
      writeFileSync(join(opts.outDir, saved), String(Array.isArray(result.report) ? result.report[0] : result.report));
    }
    const score = (k: string) => Math.round((lhr.categories[k]?.score ?? 0) * 100);
    const metric = (k: string) => lhr.audits[k]?.displayValue;
    return {
      url: lhr.finalDisplayedUrl,
      formFactor: opts.formFactor ?? "mobile",
      scores: { performance: score("performance"), accessibility: score("accessibility"), bestPractices: score("best-practices"), seo: score("seo") },
      metrics: { FCP: metric("first-contentful-paint"), LCP: metric("largest-contentful-paint"), TBT: metric("total-blocking-time"), CLS: metric("cumulative-layout-shift"), SI: metric("speed-index") },
      opportunities: Object.values(lhr.audits)
        .filter((a) => a.details?.type === "opportunity" && (a.score ?? 1) < 0.9)
        .slice(0, 6)
        .map((a) => ({ id: a.id, title: a.title, saving: a.displayValue })),
      note: "Hosts outside the allowlist were blocked during the audit, so third-party cost is not included.",
      saved,
    };
  } finally {
    await stop();
  }
}

export const netTools = [
  defineTool({
    name: "api.request",
    description: "HTTP request to an allowed target. Returns status, timing, security headers and body. On production only GET/HEAD/OPTIONS are allowed.",
    schema: z.object({
      method: z.string().default("GET"),
      url: z.string(),
      headers: z.record(z.string(), z.string()).optional(),
      body: z.unknown().optional(),
      save: z.string().optional().describe("save the exchange as evidence under this label"),
    }),
    run: async (i, ctx) => {
      const out = await apiRequest({ guard: ctx.guard, rate: ctx.rate, signal: ctx.kill.signal }, i);
      if (!i.save) return out;
      const rel = `evidence/${ctx.agentId}-${i.save.replace(/[^\w.-]+/g, "-")}.http.json`;
      mkdirSync(join(ctx.runDir, "evidence"), { recursive: true });
      writeFileSync(join(ctx.runDir, rel), JSON.stringify(out, null, 2));
      return { ...out, saved: rel };
    },
  }),
  defineTool({
    name: "crawl.sitemap",
    description: "Discover same-origin routes by following links (breadth first).",
    schema: z.object({ url: z.string(), depth: z.number().int().min(0).max(4).default(2), max: z.number().int().min(1).max(200).default(60) }),
    run: (i, ctx) => crawlSite({ guard: ctx.guard, rate: ctx.rate, signal: ctx.kill.signal }, i.url, i.depth, i.max),
  }),
  defineTool({
    name: "perf.lighthouse",
    description: "Lighthouse audit (performance, accessibility, best practices, SEO) of one allowed URL. Slow: about 20 to 40 seconds.",
    schema: z.object({ url: z.string(), formFactor: z.enum(["mobile", "desktop"]).default("mobile"), label: z.string().optional() }),
    run: (i, ctx) => lighthouseAudit({ guard: ctx.guard, signal: ctx.kill.signal }, i.url, { formFactor: i.formFactor, outDir: ctx.runDir, label: i.label }),
  }),
];
