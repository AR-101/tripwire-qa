// Where the dashboard finds things. The project root is the folder with tripwire.config.ts
// (found from TRIPWIRE_ROOT or the current folder, walking up). Local state lives in
// <root>/.tripwire/ (gitignored): the SQLite database and the secret key.
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { findRoot, runsDir } from "@tripwire/core";

export const WEB_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const ROOT = findRoot(process.env.TRIPWIRE_ROOT ?? WEB_DIR);
export const RUNS_DIR = runsDir(ROOT);
export const STATE_DIR = join(ROOT, ".tripwire");
export const PLAYBOOKS_DIR = join(ROOT, "playbooks");
mkdirSync(STATE_DIR, { recursive: true });
// App-mode keys can live in <root>/.env (never committed). Loaded here, before anything reads them;
// values already set in the shell win. Nothing here prints them.
if (existsSync(join(ROOT, ".env"))) process.loadEnvFile(join(ROOT, ".env"));

/** SQLite file URL with forward slashes (libsql and the Prisma CLI both accept it on Windows). */
export const DB_URL = process.env.TRIPWIRE_DATABASE_URL ?? `file:${join(STATE_DIR, "tripwire.db").replace(/\\/g, "/")}`;

/** Run folder names are timestamps; anything else is refused before it touches the disk. */
export const RUN_ID = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}$/;
export const runDir = (id: string) => {
  if (!RUN_ID.test(id)) throw new HttpError(404, "no such run");
  return join(RUNS_DIR, id);
};

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
