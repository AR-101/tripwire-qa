// Writes THIRD_PARTY_NOTICES.md from `pnpm licenses list --prod --json` plus the hand-written
// sections below. No dependencies. Output is sorted, so the same install gives the same file.
// Run: node scripts/third-party-notices.mjs
import { execSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const byLicence = JSON.parse(execSync("pnpm licenses list --prod --json", { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "inherit"] }));

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const cmpVersion = (a, b) => a.localeCompare(b, "en", { numeric: true });

// Per licence: package names in order, each with its versions in order.
const groups = Object.keys(byLicence).sort(cmp).map((licence) => {
  const merged = new Map();
  for (const p of byLicence[licence]) merged.set(p.name, [...new Set([...(merged.get(p.name) ?? []), ...p.versions])]);
  const packages = [...merged.keys()].sort(cmp).map((name) => ({ name, versions: merged.get(name).sort(cmpVersion) }));
  return { licence, packages };
});
const versionsOf = new Map();
for (const g of groups) for (const p of g.packages) versionsOf.set(p.name, [...(versionsOf.get(p.name) ?? []), ...p.versions].sort(cmpVersion));

// Tools that are development dependencies are not in the pnpm list, so their pinned version comes from package.json.
const pinned = (pkgJson, name) => {
  const j = JSON.parse(readFileSync(join(root, pkgJson), "utf8"));
  return j.dependencies?.[name] ?? j.devDependencies?.[name];
};
const version = (name, pkgJson) => versionsOf.get(name)?.join(", ") ?? (pkgJson && pinned(pkgJson, name)) ?? "see lockfile";

// Written by hand. Licences were read from each package's package.json in node_modules.
const KEY = [
  { label: "REA", pkg: "rea-agents", from: "package.json", licence: "MIT", url: "https://github.com/morluto/rea", note: "Recon. Used as an installed npm package, never vendored." },
  { label: "Playwright", pkg: "playwright", licence: "Apache-2.0", url: "https://github.com/microsoft/playwright", note: "Drives the browser in App mode." },
  { label: "Selenium WebDriver", pkg: "selenium-webdriver", licence: "Apache-2.0", url: "https://github.com/SeleniumHQ/selenium", note: "The second engine: replays key results in a separate browser driver." },
  { label: "Playwright MCP", pkg: "@playwright/mcp", from: "package.json", licence: "Apache-2.0", url: "https://github.com/microsoft/playwright-mcp", note: "Drives the browser in Claude Code mode." },
  { label: "axe-core", pkg: "axe-core", licence: "MPL-2.0", url: "https://github.com/dequelabs/axe-core", note: "Accessibility scans. Used unmodified." },
  { label: "Lighthouse", pkg: "lighthouse", licence: "Apache-2.0", url: "https://github.com/GoogleChrome/lighthouse", note: "Performance audits." },
  { label: "MCP TypeScript SDK", pkg: "@modelcontextprotocol/sdk", licence: "MIT", url: "https://github.com/modelcontextprotocol/typescript-sdk", note: "Client for REA and for ticket and chat servers." },
  { label: "Next.js", pkg: "next", licence: "MIT", url: "https://github.com/vercel/next.js", note: "Dashboard." },
  { label: "React", pkg: "react", licence: "MIT", url: "https://github.com/facebook/react", note: "Dashboard." },
  { label: "Framer Motion", pkg: "framer-motion", licence: "MIT", url: "https://github.com/motiondivision/motion", note: "Dashboard animation." },
  { label: "Prisma", pkg: "@prisma/client", licence: "Apache-2.0", url: "https://github.com/prisma/prisma", note: "Dashboard database access." },
  { label: "libSQL client", pkg: "@libsql/client", licence: "MIT", url: "https://github.com/tursodatabase/libsql-client-ts", note: "Local SQLite file for the dashboard." },
  { label: "Zod", pkg: "zod", licence: "MIT", url: "https://github.com/colinhacks/zod", note: "Schemas for tool input and agent output." },
  { label: "Radix UI", pkg: "radix-ui", licence: "MIT", url: "https://github.com/radix-ui/primitives", note: "Dashboard UI primitives." },
  { label: "Lucide", pkg: "lucide-react", licence: "ISC", url: "https://github.com/lucide-icons/lucide", note: "Icons." },
  { label: "Tailwind CSS", pkg: "tailwindcss", from: "packages/web/package.json", licence: "MIT", url: "https://github.com/tailwindlabs/tailwindcss", note: "Dashboard styles, at build time." },
];

// Licences that need no second look. Anything else is listed under "Licences to review".
const COMMON = /^(MIT|ISC|BSD(-.+)?|Apache-2\.0|MPL-2\.0|0BSD|BlueOak-.+|CC0-.+|Unlicense|Python-2\.0|OFL-.+)$/i;
const isCommon = (expr) => expr.replace(/[()]/g, " ").split(/\s+(?:and|or)\s+/i).every((t) => COMMON.test(t.trim()));
const review = groups.filter((g) => !isCommon(g.licence));

const total = groups.reduce((n, g) => n + g.packages.length, 0);
const out = [];
out.push(
  "# Third-party notices",
  "",
  "Tripwire QA is MIT licensed, copyright 2026 AR Designs (see `LICENSE`). It is built on the open-source",
  "projects below. Each one stays under its own licence, and its licence text ships inside its package",
  "in `node_modules`. This repository does not contain or modify their source.",
  "",
  "This file is generated. Do not edit it by hand: change `scripts/third-party-notices.mjs` and run",
  "`node scripts/third-party-notices.mjs`.",
  "",
  "## Key components",
  "",
  "| Component | Package | Version | Licence | Used for |",
  "|---|---|---|---|---|",
  ...KEY.map((k) => `| [${k.label}](${k.url}) | \`${k.pkg}\` | ${version(k.pkg, k.from)} | ${k.licence} | ${k.note} |`),
  "",
  "## Fonts",
  "",
  "The reports, the dashboard and the site embed latin subsets of four fonts, unmodified, under the",
  "SIL Open Font License, Version 1.1. The licence text is in `packages/core/assets/fonts/OFL.txt`.",
  "",
  "- Poppins. Copyright 2020 The Poppins Project Authors (https://github.com/itfoundry/Poppins)",
  "- Figtree. Copyright 2022 The Figtree Project Authors (https://github.com/erikdkennedy/figtree)",
  "- Outfit. Copyright 2021 The Outfit Project Authors (https://github.com/Outfitio/Outfit-Fonts)",
  "- JetBrains Mono. Copyright 2020 The JetBrains Mono Project Authors (https://github.com/JetBrains/JetBrainsMono)",
  "",
  "## Referenced, not included",
  "",
  "- REST Assured (Apache-2.0, https://github.com/rest-assured/rest-assured). Tripwire writes test files that use it. Its code is not in this repository; Maven fetches it when those tests run. Apache Maven (Apache-2.0) and a Java kit are tools you install yourself; Tripwire only starts them.",
  "- CodeGraph (MIT, https://github.com/colbymchenry/codegraph). An optional code map you install yourself; Tripwire runs its `sync` command and reads the map it keeps in a project's `.codegraph/` folder. None of its code is in this repository.",
  "- 0security (MIT or Apache-2.0, https://github.com/0sec-labs/0security). An optional security engine you install yourself; Tripwire finds it and starts it for `tripwire security`. None of its code is in this repository, and its source-available `enterprise/` folder is not used. Its list of risks in AI tool settings files inspired the rules of Tripwire's own check, which were written separately.",
  "",
  "## Design inspiration",
  "",
  "Visual inspiration only. No code or art from these projects is in this repository.",
  "",
  "- https://github.com/Olivia295/grokbot-team-monitor-UI",
  "- https://github.com/finktheartist/sakuga-vfx",
  "",
  "## Ideas",
  "",
  "Ideas from these projects are discussed in `docs/design`. No code was copied.",
  "",
  "- https://github.com/666ghj/MiroFish",
  "- https://github.com/Jakeschincariol/arena-skill",
  "",
);
if (review.length) {
  out.push(
    "## Licences to review",
    "",
    "These production dependencies are not under one of the common permissive licences (MIT, ISC, BSD,",
    "Apache-2.0, MPL-2.0, 0BSD, BlueOak, CC0, Unlicense, Python-2.0, OFL). Each arrives through another",
    "package and is used as installed.",
    "",
    ...review.flatMap((g) => g.packages.map((p) => `- ${p.name} ${p.versions.join(", ")}: ${g.licence}`)),
    "",
  );
}
out.push(
  "## All production dependencies",
  "",
  `${total} packages, direct and transitive, as reported by \`pnpm licenses list --prod\`, grouped by licence.`,
  "Optional packages built for one operating system (for example the `@img/sharp-*` binaries) are listed",
  "for the platform this file was generated on.",
  "",
);
for (const g of groups) {
  out.push(`### ${g.licence} (${g.packages.length})`, "", ...g.packages.map((p) => `- ${p.name} ${p.versions.join(", ")}`), "");
}

writeFileSync(join(root, "THIRD_PARTY_NOTICES.md"), out.join("\n"));
console.log(`THIRD_PARTY_NOTICES.md: ${total} packages, ${groups.length} licences${review.length ? `, to review: ${review.map((g) => g.licence).join("; ")}` : ""}`);
