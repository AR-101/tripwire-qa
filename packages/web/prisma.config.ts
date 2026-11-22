// Prisma CLI settings. The database is a local SQLite file in .tripwire/ at the repo root
// (gitignored). Override with TRIPWIRE_DATABASE_URL, for example to point at another file.
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  datasource: { url: process.env.TRIPWIRE_DATABASE_URL ?? "file:../../.tripwire/tripwire.db" },
});
