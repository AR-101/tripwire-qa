// Maintainer check: confirms every planted bug in Courtside is still present.
// Usage: node scripts/verify-bugs.mjs [baseUrl]   (server must be running)
// Agents never run or read this file.
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const BASE = process.argv[2] || "http://127.0.0.1:4100";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const results = [];
const record = (n, name, ok, detail) => results.push({ n, name, ok, detail });

async function call(method, path, body, cookie) {
  const res = await fetch(BASE + path, {
    method, redirect: "manual",
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text, cookie: res.headers.get("set-cookie")?.split(";")[0] };
}
const loginA = async () => (await call("POST", "/api/login", { email: "usera@courtside.test", password: "Courtside#A1" })).cookie;
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const card = { card: "4242 4242 4242 4242", exp: "12/30", cvc: "123" };

await call("POST", "/api/__reset");

// 1. empty password accepted
{
  const r = await call("POST", "/api/signup", { name: "Empty Pass", email: `empty${Date.now()}@courtside.test`, password: "" });
  record(1, "Sign-up accepts empty password", r.status === 200 && !!r.cookie, `status ${r.status}`);
}

// 2. partial refund wrong
{
  const c = await loginA();
  const pay = await call("POST", "/api/pay", { courtId: 3, date: day(5), hours: "18,19", ...card }, c);
  const id = pay.json?.bookingId;
  const b = (await call("GET", `/api/bookings/${id}`, null, c)).json;
  const r = await call("POST", `/api/bookings/${id}/cancel`, { slotIds: [b.slots[1].id] }, c);
  record(2, "Partial cancellation refunds full total", r.json?.refund === 5000, `refund ${r.json?.refund} (correct: 2500)`);
}

// 3. double submit creates two bookings
{
  const c = await loginA();
  const body = { courtId: 2, date: day(6), hours: "20", ...card };
  const [a, b] = await Promise.all([call("POST", "/api/pay", body, c), call("POST", "/api/pay", body, c)]);
  record(3, "Double Pay creates two bookings", a.status === 200 && b.status === 200 && a.json.bookingId !== b.json.bookingId, `ids ${a.json?.bookingId}, ${b.json?.bookingId}`);
}

// 4. confirm button hidden at <=400px (static check; layout is checked in a browser)
{
  const css = readFileSync(join(ROOT, "public/style.css"), "utf8");
  const ok = /max-width:\s*400px[\s\S]*?\.summary-info\s*{\s*flex:\s*0 0 360px/.test(css) && /\.summary\s*{[^}]*overflow:\s*hidden/.test(css);
  record(4, "Confirm button pushed off-screen at 375px", ok, "CSS rule present (confirm visually at 375x812)");
}

// 5. low contrast error
{
  const css = readFileSync(join(ROOT, "public/style.css"), "utf8");
  const rule = css.match(/\.alert-error\s*{([^}]*)}/)[1];
  const fg = rule.match(/[^-]color:\s*(#[0-9a-f]{6})/i)[1];
  const bg = rule.match(/background:\s*(#[0-9a-f]{6})/i)[1];
  const lum = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [l1, l2] = [lum(fg), lum(bg)].sort((x, y) => y - x);
  const ratio = (l1 + 0.05) / (l2 + 0.05);
  record(5, "Error message contrast below 4.5:1", ratio < 4.5, `${fg} on ${bg} = ${ratio.toFixed(2)}:1`);
}

// 6. IDOR
{
  const c = await loginA();
  const page = await call("GET", "/bookings/1002", null, c);
  const api = await call("GET", "/api/bookings/1002", null, c);
  record(6, "User A can view User B's booking", page.status === 200 && page.text.includes("userb@courtside.test") && api.json?.userId === 2, `page ${page.status}, api userId ${api.json?.userId}`);
}

await call("POST", "/api/__reset");
for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  #${r.n} ${r.name}  (${r.detail})`);
const n = results.filter((r) => r.ok).length;
console.log(`\n${n}/6 planted bugs present`);
process.exit(n === 6 ? 0 : 1);
