import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export const money = (usd: number | null | undefined, digits = 2) =>
  usd == null ? "-" : usd === 0 ? "$0" : usd < 0.01 ? "<$0.01" : `$${usd.toFixed(digits)}`;

export const compact = (n: number | null | undefined) =>
  n == null ? "-" : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}k` : String(n);

export function duration(ms: number) {
  if (!Number.isFinite(ms) || ms < 0) return "0:00";
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}

export function ago(iso: string | null | undefined) {
  if (!iso) return "";
  const d = Date.now() - new Date(iso).getTime();
  if (d < 60_000) return "just now";
  if (d < 3_600_000) return `${Math.floor(d / 60_000)} min ago`;
  if (d < 86_400_000) return `${Math.floor(d / 3_600_000)} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** Run folder ids are UTC timestamps; show them in local time. */
export const runTitle = (id: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})/.exec(id);
  if (!m) return id;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
  return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
};

/** URL of a file inside a run folder, served by the dashboard (paths like evidence/x.png). */
export const fileUrl = (runId: string, rel: string) =>
  `/api/runs/${runId}/files/${rel.replace(/^\.?\//, "").split("/").map(encodeURIComponent).join("/")}`;

export const isImage = (p: string) => /\.(png|jpe?g|gif|webp)$/i.test(p);
export const isVideo = (p: string) => /\.(webm|mp4)$/i.test(p);
