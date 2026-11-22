// zod -> JSON Schema for tool parameters and structured output, plus tool-name encoding.
import { z, type ZodType } from "zod";

/** Plain JSON Schema object without the `$schema` key (no provider wants it). */
export function jsonSchema(schema: ZodType): Record<string, unknown> {
  const s = z.toJSONSchema(schema, { target: "draft-7", unrepresentable: "any" }) as Record<string, unknown>;
  delete s.$schema;
  return s;
}

// Anthropic and OpenAI allow ^[a-zA-Z0-9_-]{1,64}$ in tool names, so "browser.open" travels as "browser__open".
export const encodeToolName = (n: string) => n.replace(/\./g, "__");
export const decodeToolName = (n: string) => n.replace(/__/g, ".");

/** Pulls the first JSON object or array out of model text (handles ```json fences). */
export function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = (fenced ? fenced[1] : text).trim();
  try { return JSON.parse(body); } catch {}
  const start = body.search(/[[{]/);
  if (start < 0) throw new Error("no JSON found in the response");
  const open = body[start];
  const close = open === "{" ? "}" : "]";
  const end = body.lastIndexOf(close);
  if (end <= start) throw new Error("no complete JSON found in the response");
  return JSON.parse(body.slice(start, end + 1));
}
