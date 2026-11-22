// The dashboard database: SQLite through Prisma's libsql adapter (no native Prisma engine).
// Migrations in prisma/migrations are applied when the server starts.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { PrismaLibSql } from "@prisma/adapter-libsql";
import { PrismaClient } from "../generated/prisma/client.ts";
import { DB_URL, WEB_DIR } from "./paths.ts";

let client: PrismaClient | undefined;

export function db(): PrismaClient {
  return (client ??= new PrismaClient({ adapter: new PrismaLibSql({ url: DB_URL }) }));
}

/** prisma migrate deploy: applies pending migrations, never resets data. */
export function migrate() {
  const cli = join(WEB_DIR, "node_modules", "prisma", "build", "index.js");
  try {
    execFileSync(process.execPath, [cli, "migrate", "deploy"], {
      cwd: WEB_DIR, env: { ...process.env, TRIPWIRE_DATABASE_URL: DB_URL }, stdio: "pipe", timeout: 120_000,
    });
  } catch (e) {
    const err = e as { stdout?: Buffer; stderr?: Buffer; message: string };
    throw new Error(`database migration failed: ${(err.stderr?.toString() || err.stdout?.toString() || err.message).trim().slice(-800)}`);
  }
}
