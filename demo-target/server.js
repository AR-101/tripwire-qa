// Courtside: a small court booking app used to measure Tripwire QA.
// Zero dependencies. Run: node server.js  (http://127.0.0.1:4100)
// It contains deliberately planted bugs. Agents must never read ANSWERS.md.

import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { join, dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";

const PORT = Number(process.env.PORT || 4100);
const HOST = process.env.HOST || "127.0.0.1";
const ROOT = dirname(fileURLToPath(import.meta.url));
const ALLOW_RESET = process.env.DEMO_RESET !== "0";

// ---------- data ----------
const COURTS = [
  { id: 1, name: "Court 1", surface: "Hard court", indoor: false, price: 2500 },
  { id: 2, name: "Court 2", surface: "Hard court", indoor: false, price: 2500 },
  { id: 3, name: "Court 3", surface: "Synthetic grass", indoor: true, price: 2500 },
  { id: 4, name: "Centre Court", surface: "Cushioned acrylic", indoor: true, price: 3500 },
];
const HOURS = [17, 18, 19, 20, 21];

let db;
function seed() {
  db = {
    users: [
      { id: 1, name: "Test User A", email: "usera@courtside.test", password: "Courtside#A1" },
      { id: 2, name: "Test User B", email: "userb@courtside.test", password: "Courtside#B2" },
    ],
    bookings: [],
    sessions: new Map(),
    nextBooking: 1001,
    nextSlot: 1,
  };
  const d = isoDate(3);
  createBooking(1, 1, d, [17], "4242");
  createBooking(2, 4, d, [19, 20], "4242");
}
function createBooking(userId, courtId, date, hours, last4) {
  const court = COURTS.find((c) => c.id === courtId);
  const slots = hours.map((h) => ({ id: db.nextSlot++, hour: h, price: court.price, status: "booked" }));
  const b = {
    id: db.nextBooking++, userId, courtId, date, slots,
    total: slots.reduce((s, x) => s + x.price, 0),
    refunded: 0, status: "confirmed", last4, createdAt: new Date().toISOString(),
  };
  db.bookings.push(b);
  return b;
}
seed();

// ---------- helpers ----------
function isoDate(daysFromToday) {
  const d = new Date();
  d.setDate(d.getDate() + daysFromToday);
  return d.toISOString().slice(0, 10);
}
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const lkr = (n) => "LKR " + Number(n).toLocaleString("en-US");
const hourLabel = (h) => `${((h + 11) % 12) + 1}:00 ${h >= 12 ? "pm" : "am"}`;
const niceDate = (iso) => new Date(iso + "T00:00:00").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseCookies(req) {
  return Object.fromEntries((req.headers.cookie || "").split(";").map((p) => p.trim().split("=")).filter((p) => p[0]));
}
function currentUser(req) {
  const sid = parseCookies(req).sid;
  const uid = sid && db.sessions.get(sid);
  return uid ? db.users.find((u) => u.id === uid) : null;
}
async function readBody(req) {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  try { return JSON.parse(raw || "{}"); } catch { return {}; }
}
function send(res, status, body, headers = {}) {
  res.writeHead(status, { "content-type": "text/html; charset=utf-8", ...headers });
  res.end(body);
}
const json = (res, status, obj, headers = {}) => send(res, status, JSON.stringify(obj), { "content-type": "application/json", ...headers });
const redirect = (res, to) => send(res, 302, "", { location: to });

// ---------- layout ----------
const NAV_LABELS = {
  en: { navLabel: "Main", courts: "Courts", bookings: "My bookings", logout: "Log out", login: "Log in", signup: "Sign up" },
  si: { navLabel: "ප්‍රධාන", courts: "සියලු ක්‍රීඩාංගණ", bookings: "මගේ වෙන්කිරීම්", logout: "පිටවන්න", login: "ගිණුමට පිවිසෙන්න", signup: "ලියාපදිංචි වන්න" },
  ta: { navLabel: "முதன்மை", courts: "மைதானங்கள்", bookings: "என் முன்பதிவுகள்", logout: "வெளியேறு", login: "உள்நுழையவும்", signup: "பதிவு செய்க" },
};
const FOOTER_HTML = {
  en: `Courtside demo app for Tripwire QA. Test data only. Payments are simulated. · <a href="/terms">Terms and conditions</a>`,
  si: `Tripwire QA සඳහා වන Courtside ආදර්ශන යෙදුමකි. පරීක්ෂණ දත්ත පමණි. ගෙවීම් අනුකරණය කර ඇත. · <a href="/terms">Terms and conditions</a>`,
  ta: `Tripwire QA சோதனைக்கான Courtside மாதிரி செயலி. சோதனைத் தரவு மட்டுமே. கட்டணங்கள் மாதிரியானவை. · <a href="/terms">விதிமுறைகள் மற்றும் நிபந்தனைகள்</a>`,
};

function langSwitcher(lang) {
  return `<div class="lang-switch" aria-label="Language"><a href="/"${lang === "en" ? ' aria-current="page"' : ""}>English</a> | <a href="/si"${lang === "si" ? ' aria-current="page"' : ""}>සිංහල</a> | <a href="/ta"${lang === "ta" ? ' aria-current="page"' : ""}>தமிழ்</a></div>`;
}

function page(title, user, body, opts = {}) {
  const lang = opts.lang || "en";
  const nav = NAV_LABELS[lang] || NAV_LABELS.en;
  const foot = FOOTER_HTML[lang] || FOOTER_HTML.en;
  const homeHref = lang === "en" ? "/" : `/${lang}`;
  return `<!doctype html>
<html lang="${esc(lang)}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · Courtside</title>
<link rel="icon" href="/favicon.svg"><link rel="stylesheet" href="/style.css">
${opts.headExtra || ""}
</head><body${opts.bodyClass ? ` class="${opts.bodyClass}"` : ""}>
<header class="topbar">
  <a class="brand" href="${homeHref}"><img src="/favicon.svg" alt="" width="28" height="28"> Courtside</a>
  ${opts.langSwitcher ? langSwitcher(lang) : ""}
  <nav aria-label="${esc(nav.navLabel)}">
    <a href="/courts">${esc(nav.courts)}</a>
    ${user ? `<a href="/bookings">${esc(nav.bookings)}</a><a href="/account">${esc(user.name)}</a><a href="/logout">${esc(nav.logout)}</a>`
           : `<a href="/login">${esc(nav.login)}</a><a class="btn btn-small" href="/signup">${esc(nav.signup)}</a>`}
  </nav>
</header>
<main id="main">${body}</main>
<footer class="foot">${foot}</footer>
<script src="/app.js"></script>
</body></html>`;
}
const needLogin = (res, to) => redirect(res, `/login?next=${encodeURIComponent(to)}`);

const LOCALIZED_HOMES = {
  si: {
    title: "ක්‍රීඩාංගණයක් වෙන්කරගන්න",
    heroTitle: "මිනිත්තුවකින් ක්‍රීඩාංගණයක් වෙන්කරගන්න.",
    heroLead: "ක්‍රීඩාංගණ හතරක්, ප.ව. 5 සිට සවස වේලාවන්, කාඩ්පතෙන් ගෙවන්න. ඕනෑම වේලාවක් අවලංගු කර මුදල් ආපසු ලබාගන්න.",
    heroBtn: "Book now",
    courtsHeading: "ලබා ගත හැකි උසාවිය",
    bookCourtBtn: "උසාවිය වෙන්කරගන්න",
    perHour: "පැයට",
    indoor: "ගෘහස්ථ",
    outdoor: "එළිමහන්",
    courts: [
      { id: 1, name: "ක්‍රීඩාංගණය 1", surface: "දෘඪ පිටිය" },
      { id: 2, name: "ක්‍රීඩාංගණය 2", surface: "දෘඪ පිටිය" },
      { id: 3, name: "ක්‍රීඩාංගණය 3", surface: "කෘත්‍රිම තණකොළ" },
      { id: 4, name: "මධ්‍ය ක්‍රීඩාංගණය", surface: "කුෂන් කළ ඇක්‍රිලික්" },
    ],
    howHeading: "ක්‍රියාත්මක වන ආකාරය",
    steps: [
      { title: "1. ක්‍රීඩාංගණය සහ වේලාව තෝරන්න", desc: "ඔබ කැමති ක්‍රීඩාංගණය, දිනය සහ සවස් වරුවේ වේලාවක් තෝරාගන්න." },
      { title: "2. அட்டை மூலம் பாதுகாப்பாகப் பணம் செலுத்துங்கள்", desc: "உங்கள் வங்கி அட்டை மூலம் சில நொடிகளில் முன்பதிவை உறுதி செய்யுங்கள்." },
      { title: "3. ක්‍රීඩා කරන්න හෝ අවලංගු කරන්න", desc: "නියමිත වේලාවට පැමිණ ක්‍රීඩා කරන්න, නැතහොත් ඕනෑම වේලාවක් අවලංගු කර මුදල් ආපසු ලබාගන්න." },
    ],
    signinPrompt: "ඔබට දැනටමත් ගිණුමක් තිබේද?",
    signinLink: "ඇතුළු වන්න",
  },
  ta: {
    title: "மைதானத்தை முன்பதிவு செய்யுங்கள்",
    headExtra: `<style>
@font-face {
  font-family: "Courtside Tamil";
  src: url("/fonts/courtside-tamil.woff2") format("woff2");
  font-display: swap;
}
:root, body {
  font-family: "Courtside Tamil", sans-serif;
}
</style>`,
    heroTitle: "ஒரு நிமிடத்தில் மைதானத்தை முன்பதிவு செய்யுங்கள்.",
    heroLead: "நான்கு மைதானங்கள், மாலை 5 மணி முதல் நேர இடைவெளிகள், அட்டை மூலம் பணம் செலுத்துங்கள். எந்த நேரத்தையும் ரத்து செய்து பணத்தைத் திரும்பப் பெறுங்கள்.",
    heroBtn: "இப்போதே முன்பதிவு செய்யுங்கள்",
    courtsHeading: "கிடைக்கும் நீதிமன்றம்",
    bookCourtBtn: "நீதிமன்றம் முன்பதிவு செய்யுங்கள்",
    perHour: "மணிக்கு",
    indoor: "உட்புறம்",
    outdoor: "வெளிப்புறம்",
    courts: [
      { id: 1, name: "மைதானம் 1", surface: "கடினத் தளம்" },
      { id: 2, name: "மைதானம் 2", surface: "கடினத் தளம்" },
      { id: 3, name: "மைதானம் 3", surface: "செயற்கைப் புல்" },
      { id: 4, name: "மத்திய மைதானம்", surface: "குஷன் அக்ரிலிக்" },
    ],
    howHeading: "எப்படி செயல்படுகிறது",
    steps: [
      { title: "1. மைதானத்தையும் நேரத்தையும் தேர்ந்தெடுக்கவும்", desc: "உங்களுக்கு விருப்பமான மைதானம், தேதி மற்றும் மாலை நேர இடைவெளியைத் தேர்ந்தெடுக்கவும்." },
      { title: "2. அட்டை மூலம் பாதுகாப்பாகப் பணம் செலுத்துங்கள்", desc: "உங்கள் வங்கி அட்டை மூலம் சில நொடிகளில் முன்பதிவை உறுதி செய்யுங்கள்." },
      { title: "3. விளையாடுங்கள் அல்லது ரத்து செய்யுங்கள்", desc: "நேரத்திற்கு வந்து விளையாடுங்கள், அல்லது எந்த நேர இடைவெளியையும் ரத்து செய்து பணத்தைத் திரும்பப் பெறுங்கள்." },
    ],
    signinPrompt: "ஏற்கனவே கணக்கு உள்ளதா?",
    signinLink: "உள்நுழையவும்",
  },
};

function renderLocalizedHome(req, res, user, lang) {
  const t = LOCALIZED_HOMES[lang];
  const cards = COURTS.map((c) => {
    const lc = t.courts.find((x) => x.id === c.id);
    return `<article class="card"><h3>${esc(lc.name)}</h3><p>${esc(lc.surface)} · ${esc(c.indoor ? t.indoor : t.outdoor)}</p><p class="price">${lkr(c.price)} / ${esc(t.perHour)}</p></article>`;
  }).join("");
  const steps = t.steps.map((s) => `<li class="step"><h3>${esc(s.title)}</h3><p>${esc(s.desc)}</p></li>`).join("");
  send(res, 200, page(t.title, user, `
<section class="hero">
  <h1>${esc(t.heroTitle)}</h1>
  <p class="lead">${esc(t.heroLead)}</p>
  <a class="btn" href="/courts">${esc(t.heroBtn)}</a>
</section>
<section>
  <h2 class="section-title">${esc(t.courtsHeading)}</h2>
  <div class="grid">${cards}</div>
  <div class="section-actions"><a class="btn btn-ghost" href="/courts">${esc(t.bookCourtBtn)}</a></div>
</section>
<section class="how-it-works">
  <h2 class="section-title">${esc(t.howHeading)}</h2>
  <ol class="steps">${steps}</ol>
  ${user ? "" : `<p class="signin-note">${esc(t.signinPrompt)} <a href="/login">${esc(t.signinLink)}</a></p>`}
</section>`, { lang, langSwitcher: true, headExtra: t.headExtra || "" }));
}

// ---------- pages ----------
const pages = {
  home(req, res, user) {
    send(res, 200, page("Book a court", user, `
<section class="hero">
  <h1>Book a court in under a minute.</h1>
  <p class="lead">Four courts, evening slots from 5 pm, pay by card. Cancel any slot and get refunded for it.</p>
  <a class="btn" href="/courts">See courts</a>
</section>
<section class="grid">
  ${COURTS.map((c) => `<article class="card"><h2>${esc(c.name)}</h2><p>${esc(c.surface)} · ${c.indoor ? "Indoor" : "Outdoor"}</p><p class="price">${lkr(c.price)} / hour</p></article>`).join("")}
</section>`, { langSwitcher: true }));
  },

  homeSi(req, res, user) {
    return renderLocalizedHome(req, res, user, "si");
  },

  homeTa(req, res, user) {
    return renderLocalizedHome(req, res, user, "ta");
  },

  terms(req, res, user) {
    send(res, 200, page("Terms and conditions", user, `
<section class="narrow">
  <h1>Terms and conditions</h1>
  <p>Courtside is a demo booking application. Bookings, cards, and refunds are simulated for testing purposes only.</p>
  <p><a class="btn btn-ghost" href="/">Back to home</a></p>
</section>`));
  },

  signup(req, res, user) {
    send(res, 200, page("Sign up", user, `
<section class="narrow">
  <h1>Create your account</h1>
  <form class="form" data-api="/api/signup" novalidate>
    <div class="alert-error" role="alert" hidden></div>
    <label>Full name <input name="name" autocomplete="name" required></label>
    <label>Email <input name="email" type="email" autocomplete="email" required></label>
    <label>Password <input name="password" type="password" autocomplete="new-password">
      <small class="hint">At least 8 characters.</small></label>
    <button class="btn" type="submit">Create account</button>
  </form>
  <p>Already have an account? <a href="/login">Log in</a></p>
</section>`));
  },

  login(req, res, user, url) {
    const next = url.searchParams.get("next") || "/bookings";
    send(res, 200, page("Log in", user, `
<section class="narrow">
  <h1>Log in</h1>
  <form class="form" data-api="/api/login" novalidate>
    <input type="hidden" name="next" value="${esc(next)}">
    <div class="alert-error" role="alert" hidden></div>
    <label>Email <input name="email" type="email" autocomplete="email" required></label>
    <label>Password <input name="password" type="password" autocomplete="current-password" required></label>
    <button class="btn" type="submit">Log in</button>
  </form>
  <p>New here? <a href="/signup">Create an account</a></p>
</section>`));
  },

  logout(req, res) {
    const sid = parseCookies(req).sid;
    if (sid) db.sessions.delete(sid);
    redirect(res, "/", );
  },

  courts(req, res, user) {
    send(res, 200, page("Courts", user, `
<h1>Courts</h1>
<section class="grid">
  ${COURTS.map((c) => `<article class="card">
    <h2>${esc(c.name)}</h2><p>${esc(c.surface)} · ${c.indoor ? "Indoor" : "Outdoor"}</p>
    <p class="price">${lkr(c.price)} / hour</p>
    <a class="btn btn-ghost" href="/courts/${c.id}">Choose times</a></article>`).join("")}
</section>`));
  },

  court(req, res, user, url, id) {
    const court = COURTS.find((c) => c.id === Number(id));
    if (!court) return notFound(req, res, user);
    const date = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get("date") || "") ? url.searchParams.get("date") : isoDate(1);
    const taken = new Set(db.bookings.filter((b) => b.courtId === court.id && b.date === date)
      .flatMap((b) => b.slots.filter((s) => s.status === "booked").map((s) => s.hour)));
    send(res, 200, page(court.name, user, `
<h1>${esc(court.name)}</h1>
<p class="muted">${esc(court.surface)} · ${court.indoor ? "Indoor" : "Outdoor"} · ${lkr(court.price)} per hour</p>
<form class="date-pick" method="get"><label>Date <input type="date" name="date" value="${date}" min="${isoDate(0)}"></label>
  <button class="btn btn-ghost btn-small" type="submit">Show times</button></form>
<form id="slot-form" class="slots" method="get" action="/checkout">
  <input type="hidden" name="court" value="${court.id}"><input type="hidden" name="date" value="${date}">
  <fieldset><legend>Pick one or more slots on ${esc(niceDate(date))}</legend>
  ${HOURS.map((h) => `<label class="slot${taken.has(h) ? " taken" : ""}">
     <input type="checkbox" name="h" value="${h}"${taken.has(h) ? " disabled" : ""} data-price="${court.price}">
     <span>${hourLabel(h)}</span><small>${taken.has(h) ? "Booked" : lkr(court.price)}</small></label>`).join("")}
  </fieldset>
  <div class="summary" id="summary">
    <div class="summary-info"><strong id="sum-count">No slots selected</strong><span id="sum-total">Total ${lkr(0)}</span></div>
    <button class="btn btn-confirm" type="submit">Confirm booking</button>
  </div>
</form>`, { bodyClass: "has-summary" }));
  },

  checkout(req, res, user, url) {
    if (!user) return needLogin(res, url.pathname + url.search);
    const court = COURTS.find((c) => c.id === Number(url.searchParams.get("court")));
    const date = url.searchParams.get("date");
    const hours = url.searchParams.getAll("h").map(Number).filter((h) => HOURS.includes(h));
    if (!court || !date || !hours.length) {
      return send(res, 400, page("Checkout", user, `<section class="narrow"><h1>Nothing to pay for</h1>
        <div class="alert-error" role="alert">Pick at least one slot first.</div><a class="btn" href="/courts">Back to courts</a></section>`));
    }
    const total = hours.length * court.price;
    send(res, 200, page("Checkout", user, `
<section class="narrow">
  <h1>Checkout</h1>
  <div class="receipt">
    <p><strong>${esc(court.name)}</strong>, ${esc(niceDate(date))}</p>
    <ul>${hours.map((h) => `<li>${hourLabel(h)} <span>${lkr(court.price)}</span></li>`).join("")}</ul>
    <p class="total">Total <span>${lkr(total)}</span></p>
  </div>
  <form id="pay-form" class="form">
    <input type="hidden" name="courtId" value="${court.id}"><input type="hidden" name="date" value="${esc(date)}">
    <input type="hidden" name="hours" value="${hours.join(",")}">
    <div class="alert-error" role="alert" hidden></div>
    <p class="test-banner">Test mode. Use card 4242 4242 4242 4242, any future expiry, any CVC.</p>
    <label>Card number <input name="card" inputmode="numeric" autocomplete="cc-number" placeholder="4242 4242 4242 4242" required></label>
    <div class="row">
      <label>Expiry <input name="exp" placeholder="MM/YY" autocomplete="cc-exp" required></label>
      <label>CVC <input name="cvc" inputmode="numeric" autocomplete="cc-csc" required></label>
    </div>
    <button class="btn" id="pay-btn" type="submit">Pay ${lkr(total)}</button>
  </form>
</section>`));
  },

  bookings(req, res, user, url) {
    if (!user) return needLogin(res, url.pathname);
    const mine = db.bookings.filter((b) => b.userId === user.id).sort((a, b) => b.id - a.id);
    send(res, 200, page("My bookings", user, `
<h1>My bookings</h1>
${mine.length ? `<table class="table"><thead><tr><th>Booking</th><th>Court</th><th>Date</th><th>Slots</th><th>Total</th><th>Status</th></tr></thead><tbody>
${mine.map((b) => `<tr><td><a href="/bookings/${b.id}">#${b.id}</a></td><td>${esc(COURTS.find((c) => c.id === b.courtId).name)}</td>
<td>${esc(niceDate(b.date))}</td><td>${b.slots.filter((s) => s.status === "booked").map((s) => hourLabel(s.hour)).join(", ") || "None"}</td>
<td>${lkr(b.total)}</td><td><span class="pill pill-${b.status}">${b.status}</span></td></tr>`).join("")}
</tbody></table>` : `<p class="empty">No bookings yet. <a href="/courts">Book a court</a>.</p>`}`));
  },

  booking(req, res, user, url, id) {
    if (!user) return needLogin(res, url.pathname);
    const b = db.bookings.find((x) => x.id === Number(id));
    if (!b) return notFound(req, res, user);
    const owner = db.users.find((u) => u.id === b.userId);
    const court = COURTS.find((c) => c.id === b.courtId);
    const fresh = url.searchParams.get("new") === "1";
    const active = b.slots.filter((s) => s.status === "booked");
    send(res, 200, page(`Booking #${b.id}`, user, `
<section class="narrow">
  ${fresh ? `<div class="alert-ok" role="status">Payment received. Your booking is confirmed.</div>` : ""}
  <h1>Booking #${b.id}</h1>
  <dl class="facts">
    <dt>Booked by</dt><dd>${esc(owner.name)} (${esc(owner.email)})</dd>
    <dt>Court</dt><dd>${esc(court.name)}</dd>
    <dt>Date</dt><dd>${esc(niceDate(b.date))}</dd>
    <dt>Paid</dt><dd>${lkr(b.total)} with card ending ${esc(b.last4)}</dd>
    <dt>Refunded</dt><dd id="refunded">${lkr(b.refunded)}</dd>
    <dt>Status</dt><dd><span class="pill pill-${b.status}">${b.status}</span></dd>
  </dl>
  <form id="cancel-form" class="form" data-booking="${b.id}">
    <div class="alert-error" role="alert" hidden></div>
    <fieldset><legend>Slots</legend>
    ${b.slots.map((s) => `<label class="slot-row"><input type="checkbox" name="slot" value="${s.id}"${s.status !== "booked" ? " disabled" : ""}>
       ${hourLabel(s.hour)} <span>${lkr(s.price)}</span> <em>${s.status === "booked" ? "" : "Cancelled"}</em></label>`).join("")}
    </fieldset>
    ${active.length ? `<button class="btn btn-danger" type="submit">Cancel selected slots</button>` : ""}
  </form>
  <p><a href="/bookings">Back to my bookings</a></p>
</section>`));
  },

  account(req, res, user, url) {
    if (!user) return needLogin(res, url.pathname);
    send(res, 200, page("Account", user, `
<section class="narrow"><h1>Your account</h1>
<dl class="facts"><dt>Name</dt><dd>${esc(user.name)}</dd><dt>Email</dt><dd>${esc(user.email)}</dd></dl>
<a class="btn btn-ghost" href="/logout">Log out</a></section>`));
  },
};

function notFound(req, res, user) {
  send(res, 404, page("Not found", user, `<section class="narrow"><h1>Page not found</h1><a class="btn" href="/">Go home</a></section>`));
}

// ---------- API ----------
const api = {
  async signup(req, res) {
    const { name = "", email = "", password = "" } = await readBody(req);
    if (!name.trim()) return json(res, 400, { error: "Please enter your name." });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return json(res, 400, { error: "Please enter a valid email address." });
    if (db.users.some((u) => u.email.toLowerCase() === email.trim().toLowerCase())) return json(res, 409, { error: "That email already has an account." });
    if (password && password.length < 8) return json(res, 400, { error: "Password must be at least 8 characters." });
    const user = { id: db.users.length + 1, name: name.trim(), email: email.trim(), password };
    db.users.push(user);
    return login(res, user, "/courts");
  },

  async login(req, res) {
    const { email = "", password = "", next = "/bookings" } = await readBody(req);
    const user = db.users.find((u) => u.email.toLowerCase() === email.trim().toLowerCase() && u.password === password);
    if (!user) return json(res, 401, { error: "Email or password is incorrect." });
    return login(res, user, next.startsWith("/") && !next.startsWith("//") ? next : "/bookings");
  },

  async pay(req, res, user) {
    if (!user) return json(res, 401, { error: "Please log in again." });
    const { courtId, date, hours = "", card = "", exp = "", cvc = "" } = await readBody(req);
    const court = COURTS.find((c) => c.id === Number(courtId));
    const hs = String(hours).split(",").map(Number).filter((h) => HOURS.includes(h));
    const digits = String(card).replace(/\s+/g, "");
    if (!court || !/^\d{4}-\d{2}-\d{2}$/.test(date || "") || !hs.length) return json(res, 400, { error: "Your selection is no longer valid. Go back and pick slots again." });
    if (!/^\d{16}$/.test(digits)) return json(res, 400, { error: "Card number must be 16 digits." });
    if (!/^(0[1-9]|1[0-2])\/\d{2}$/.test(exp)) return json(res, 400, { error: "Expiry must look like MM/YY." });
    if (!/^\d{3,4}$/.test(cvc)) return json(res, 400, { error: "CVC must be 3 or 4 digits." });
    await sleep(600); // talking to the "payment provider"
    if (digits === "4000000000000002") return json(res, 402, { error: "Your card was declined. Try another card." });
    if (digits !== "4242424242424242") return json(res, 402, { error: "Test mode only accepts the test card 4242 4242 4242 4242." });
    const taken = db.bookings.some((b) => b.courtId === court.id && b.date === date && b.slots.some((s) => s.status === "booked" && hs.includes(s.hour)) && b.createdAt < new Date(Date.now() - 2000).toISOString());
    if (taken) return json(res, 409, { error: "Someone just booked one of those slots. Pick another time." });
    const b = createBooking(user.id, court.id, date, hs, digits.slice(-4));
    return json(res, 200, { bookingId: b.id, redirect: `/bookings/${b.id}?new=1` });
  },

  async cancel(req, res, user, id) {
    if (!user) return json(res, 401, { error: "Please log in again." });
    const b = db.bookings.find((x) => x.id === Number(id));
    if (!b || b.userId !== user.id) return json(res, 404, { error: "Booking not found." });
    const { slotIds = [] } = await readBody(req);
    const chosen = b.slots.filter((s) => slotIds.map(Number).includes(s.id) && s.status === "booked");
    if (!chosen.length) return json(res, 400, { error: "Select at least one slot to cancel." });
    chosen.forEach((s) => (s.status = "cancelled"));
    const remaining = b.slots.filter((s) => s.status === "booked").length;
    const refund = b.total - b.refunded;
    b.refunded += refund;
    if (!remaining) b.status = "cancelled";
    return json(res, 200, { refund, refunded: b.refunded, message: `Cancelled. ${lkr(refund)} will be refunded to card ending ${b.last4}.` });
  },

  bookingJson(req, res, user, id) {
    if (!user) return json(res, 401, { error: "Not logged in." });
    const b = db.bookings.find((x) => x.id === Number(id));
    if (!b) return json(res, 404, { error: "Booking not found." });
    return json(res, 200, b);
  },
};

function login(res, user, next) {
  const sid = randomBytes(18).toString("hex");
  db.sessions.set(sid, user.id);
  return json(res, 200, { redirect: next }, { "set-cookie": `sid=${sid}; Path=/; HttpOnly; SameSite=Lax` });
}

// ---------- static ----------
const MIME = { ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".png": "image/png" };
async function serveStatic(res, path) {
  if (path.includes("..")) return false;
  try {
    const body = await readFile(join(ROOT, "public", path));
    res.writeHead(200, { "content-type": MIME[extname(path)] || "application/octet-stream", "cache-control": "no-cache" });
    res.end(body);
    return true;
  } catch { return false; }
}

// ---------- router ----------
const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const p = url.pathname;
  const user = currentUser(req);
  let m;
  try {
    if (req.method === "GET") {
      if (p === "/") return pages.home(req, res, user, url);
      if (p === "/si") return pages.homeSi(req, res, user, url);
      if (p === "/ta") return pages.homeTa(req, res, user, url);
      if (p === "/terms") return pages.terms(req, res, user, url);
      if (p === "/health") return json(res, 200, { ok: true });
      if (p === "/signup") return pages.signup(req, res, user, url);
      if (p === "/login") return pages.login(req, res, user, url);
      if (p === "/logout") return pages.logout(req, res, user, url);
      if (p === "/courts") return pages.courts(req, res, user, url);
      if ((m = p.match(/^\/courts\/(\d+)$/))) return pages.court(req, res, user, url, m[1]);
      if (p === "/checkout") return pages.checkout(req, res, user, url);
      if (p === "/bookings") return pages.bookings(req, res, user, url);
      if ((m = p.match(/^\/bookings\/(\d+)$/))) return pages.booking(req, res, user, url, m[1]);
      if (p === "/account") return pages.account(req, res, user, url);
      if ((m = p.match(/^\/api\/bookings\/(\d+)$/))) return api.bookingJson(req, res, user, m[1]);
      if (await serveStatic(res, p.slice(1))) return;
      return notFound(req, res, user);
    }
    if (req.method === "POST") {
      if (p === "/api/signup") return await api.signup(req, res, user);
      if (p === "/api/login") return await api.login(req, res, user);
      if (p === "/api/pay") return await api.pay(req, res, user);
      if ((m = p.match(/^\/api\/bookings\/(\d+)\/cancel$/))) return await api.cancel(req, res, user, m[1]);
      if (p === "/api/__reset" && ALLOW_RESET) { seed(); return json(res, 200, { ok: true }); }
    }
    json(res, 405, { error: "Method not allowed" });
  } catch (err) {
    console.error(err);
    json(res, 500, { error: "Something went wrong." });
  }
});

server.listen(PORT, HOST, () => console.log(`Courtside demo running at http://${HOST}:${PORT}`));
