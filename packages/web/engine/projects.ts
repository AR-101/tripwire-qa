// Projects: one imported from tripwire.config.ts (kept in step with the file), plus any
// added in the dashboard. A project becomes the TripwireConfig a run uses; its targets
// are that run's allowlist, enforced in code by the engine.
import { z } from "zod";
import { loadConfig, type TripwireConfig } from "@tripwire/core";
import { db } from "./db.ts";
import { decryptJson, encryptJson } from "./secrets.ts";
import { HttpError, ROOT } from "./paths.ts";
import type { Project } from "../generated/prisma/client.ts";

const Env = z.enum(["staging", "preview", "production"]);
const Url = z.string().trim().url().refine((u) => /^https?:\/\//i.test(u), "targets must start with http:// or https://");

export const ProjectInput = z.object({
  name: z.string().trim().min(1).max(80),
  targets: z.array(z.object({ url: Url, env: Env })).min(1).max(10),
  environment: Env.default("staging"),
  /** On an update, an empty password keeps the one already saved for that email. */
  testAccounts: z.array(z.object({ role: z.string().trim().min(1).max(60), email: z.string().trim().min(1).max(200), password: z.string().max(200) })).max(10).default([]),
  repoUrl: z.string().trim().max(300).optional().or(z.literal("")),
  criticalFlows: z.array(z.string().trim().min(1).max(200)).max(30).default([]),
  requirements: z.string().max(200_000).optional(),
  budgetUsd: z.number().min(0.05).max(100).optional(),
  rateLimitPerSecond: z.number().int().min(1).max(50).optional(),
});
/** Creating a project needs both confirmations from the person adding it. */
export const NewProject = ProjectInput.extend({
  noticeAccepted: z.literal(true, { message: "Read and accept the data notice first." }),
  permissionConfirmed: z.literal(true, { message: "Confirm you own this product or have permission to test it." }),
}).refine((p) => p.testAccounts.every((a) => a.password), { message: "Every test account needs a password.", path: ["testAccounts"] });

type Account = { role: string; email: string; password: string };

/** The view sent to the browser: passwords are never included. */
export function publicProject(p: Project) {
  let accounts: { role: string; email: string }[] = [];
  if (p.testAccounts) {
    try { accounts = decryptJson<Account[]>(p.testAccounts).map(({ role, email }) => ({ role, email })); } catch { accounts = []; }
  }
  return {
    id: p.id, name: p.name, source: p.source, environment: p.environment,
    targets: JSON.parse(p.targets) as { url: string; env: string }[],
    criticalFlows: JSON.parse(p.criticalFlows) as string[],
    testAccounts: accounts, repoUrl: p.repoUrl, hasRequirements: !!p.requirements,
    budgetUsd: p.budgetUsd, rateLimitPerSecond: p.rateLimitPerSecond,
    noticeAcceptedAt: p.noticeAcceptedAt, createdAt: p.createdAt, updatedAt: p.updatedAt,
  };
}

/** Roles and emails from tripwire.config.ts. Passwords (or env: references) stay on the server. */
export async function configAccounts(): Promise<{ role: string; email: string }[]> {
  try {
    const cfg = await loadConfig(ROOT);
    if (!Array.isArray(cfg.testAccounts)) return [];
    return cfg.testAccounts
      .map((a) => ({ role: String(a.role ?? a.name ?? "Test account"), email: String(a.email ?? a.username ?? "") }))
      .filter((a) => a.email);
  } catch {
    return [];
  }
}

/** Mirrors tripwire.config.ts into the database. Test accounts stay in the file (they may point at env:). */
export async function syncConfigProject() {
  let cfg: TripwireConfig;
  try { cfg = await loadConfig(ROOT); } catch { return; }
  const data = {
    name: cfg.name, targets: JSON.stringify(cfg.targets), environment: cfg.targets[0]?.env ?? "staging",
    criticalFlows: JSON.stringify(cfg.criticalFlows ?? []), budgetUsd: cfg.budgetUsd ?? null, rateLimitPerSecond: cfg.rateLimitPerSecond ?? null,
  };
  const existing = await db().project.findFirst({ where: { source: "config" } });
  if (existing) await db().project.update({ where: { id: existing.id }, data });
  else await db().project.create({ data: { ...data, source: "config" } });
}

export async function listProjects() {
  const rows = await db().project.findMany({ orderBy: [{ source: "asc" }, { createdAt: "asc" }] });
  return rows.map(publicProject);
}

export async function getProject(id: string) {
  const p = await db().project.findUnique({ where: { id } });
  if (!p) throw new HttpError(404, "no such project");
  return p;
}

export async function createProject(raw: unknown) {
  const i = NewProject.parse(raw);
  const p = await db().project.create({
    data: {
      name: i.name, targets: JSON.stringify(i.targets), environment: i.environment,
      testAccounts: i.testAccounts.length ? encryptJson(i.testAccounts) : null, repoUrl: i.repoUrl || null,
      criticalFlows: JSON.stringify(i.criticalFlows), requirements: i.requirements ?? null,
      budgetUsd: i.budgetUsd ?? null, rateLimitPerSecond: i.rateLimitPerSecond ?? null,
      source: "dashboard", noticeAcceptedAt: new Date(),
    },
  });
  return publicProject(p);
}

export async function updateProject(id: string, raw: unknown) {
  const p = await getProject(id);
  if (p.source === "config") throw new HttpError(409, "This project comes from tripwire.config.ts. Edit that file instead; the dashboard picks it up.");
  // An empty password keeps the saved one, so the browser never needs to hold it.
  const i = ProjectInput.parse(raw);
  const prev = p.testAccounts ? decryptJson<Account[]>(p.testAccounts) : [];
  const accounts = i.testAccounts.map((a) => ({ ...a, password: a.password || prev.find((x) => x.email === a.email)?.password || "" })).filter((a) => a.password);
  const row = await db().project.update({
    where: { id },
    data: {
      name: i.name, targets: JSON.stringify(i.targets), environment: i.environment,
      testAccounts: accounts.length ? encryptJson(accounts) : null, repoUrl: i.repoUrl || null,
      criticalFlows: JSON.stringify(i.criticalFlows), requirements: i.requirements ?? p.requirements,
      budgetUsd: i.budgetUsd ?? null, rateLimitPerSecond: i.rateLimitPerSecond ?? null,
    },
  });
  return publicProject(row);
}

export async function deleteProject(id: string) {
  const p = await getProject(id);
  if (p.source === "config") throw new HttpError(409, "This project comes from tripwire.config.ts and cannot be removed here.");
  await db().project.delete({ where: { id } });
  return { deleted: id };
}

/** The config a run of this project uses. */
export async function projectConfig(p: Project, models?: Record<string, string>): Promise<TripwireConfig> {
  if (p.source === "config") {
    const cfg = await loadConfig(ROOT);
    return { ...cfg, ...(models ? { models } : {}) };
  }
  return {
    name: p.name,
    targets: JSON.parse(p.targets),
    testAccounts: p.testAccounts ? decryptJson<Account[]>(p.testAccounts) : undefined,
    criticalFlows: JSON.parse(p.criticalFlows),
    budgetUsd: p.budgetUsd ?? undefined,
    rateLimitPerSecond: p.rateLimitPerSecond ?? undefined,
    ...(models ? { models } : {}),
  };
}
