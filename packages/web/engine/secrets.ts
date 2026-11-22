// Encryption for secrets kept in the local database (API keys entered in Settings,
// test accounts, integration tokens): AES-256-GCM with a per-install key.
// The key comes from TRIPWIRE_SECRET_KEY, or is generated once into .tripwire/secret.key
// (gitignored). Values are never logged and never sent back to the browser.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { STATE_DIR } from "./paths.ts";

let cached: Buffer | undefined;

function key(): Buffer {
  if (cached) return cached;
  const fromEnv = process.env.TRIPWIRE_SECRET_KEY;
  if (fromEnv) return (cached = createHash("sha256").update(fromEnv).digest());
  const file = join(STATE_DIR, "secret.key");
  if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString("base64"), { mode: 0o600 });
  return (cached = createHash("sha256").update(readFileSync(file, "utf8").trim()).digest());
}

export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), body.toString("base64")].join(":");
}

export function decrypt(blob: string): string {
  const [v, iv, tag, body] = blob.split(":");
  if (v !== "v1" || !iv || !tag || body === undefined) throw new Error("unreadable secret (unknown format)");
  const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  try {
    return Buffer.concat([d.update(Buffer.from(body, "base64")), d.final()]).toString("utf8");
  } catch {
    throw new Error("a stored secret could not be decrypted (was .tripwire/secret.key replaced?). Enter it again in Settings.");
  }
}

export const encryptJson = (v: unknown) => encrypt(JSON.stringify(v));
export const decryptJson = <T>(blob: string): T => JSON.parse(decrypt(blob)) as T;
