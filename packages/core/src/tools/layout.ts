// Layout check: can a person actually see and reach each control at this viewport?
// Playwright can click a button that a person cannot reach: it scrolls boxes with
// overflow: hidden in code. This check works from geometry instead, so a Confirm button
// pushed out of a clipped bar at 375px is reported, not silently clicked.
//
// layoutCheck runs inside the page (page.evaluate / locator.evaluate), so it must not
// use anything from this module's scope.

export interface LayoutIssue {
  issue: "cut-off" | "off-screen" | "covered" | "page-overflow";
  element: string;
  detail: string;
  visiblePct?: number;
}
export interface LayoutResult { url: string; viewport: string; checked: number; issues: LayoutIssue[] }

/** With an element: checks that one element. With null: checks every visible control on the page. */
export function layoutCheck(target: Element | null): LayoutResult {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const ROLES: Record<string, string> = { A: "link", BUTTON: "button", SELECT: "combobox", TEXTAREA: "textbox", SUMMARY: "button" };
  const name = (el: Element) => {
    const input = el as HTMLInputElement;
    let role = el.getAttribute("role") || ROLES[el.tagName] || el.tagName.toLowerCase();
    if (el.tagName === "INPUT") role = ["submit", "button", "reset"].includes(input.type) ? "button" : ["checkbox", "radio"].includes(input.type) ? input.type : "textbox";
    const text = el.getAttribute("aria-label")
      || (el.tagName === "INPUT" && ["submit", "button", "reset"].includes(input.type) ? input.value : "")
      || (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent)
      || el.textContent
      || input.placeholder || input.name || el.id || "";
    return `${role} "${text.replace(/\s+/g, " ").trim().slice(0, 60)}"`;
  };
  const desc = (el: Element) => {
    const cls = typeof el.className === "string" ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 2) : [];
    return `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}${cls.length ? "." + cls.join(".") : ""}`;
  };
  const pinned = (el: Element | null) => {
    for (let p = el; p && p !== document.documentElement; p = p.parentElement) {
      const pos = getComputedStyle(p).position;
      if (pos === "fixed" || pos === "sticky") return true;
    }
    return false;
  };
  const shown = (el: Element) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    if (r.width < 2 || r.height < 2) return false;                 // screen-reader-only helpers
    if (cs.visibility === "hidden" || cs.display === "none" || Number(cs.opacity) === 0) return false;
    if (r.right < -500 || r.bottom < -500) return false;          // moved off-screen on purpose (skip links)
    if (el.closest("[aria-hidden=true], [inert]")) return false;
    return true;
  };

  const issues: LayoutIssue[] = [];
  const check = (el: Element) => {
    const r = el.getBoundingClientRect();
    const area = r.width * r.height;
    // 1. Cut off by a box a person cannot scroll (overflow hidden or clip). Scroll offsets
    //    on those boxes were set by code, so measure where the element sits without them.
    let dx = 0, dy = 0;
    for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) {
      const cs = getComputedStyle(p);
      const clipX = cs.overflowX === "hidden" || cs.overflowX === "clip";
      const clipY = cs.overflowY === "hidden" || cs.overflowY === "clip";
      if (!clipX && !clipY) continue;
      if (clipX) dx += p.scrollLeft;
      if (clipY) dy += p.scrollTop;
      const pr = p.getBoundingClientRect();
      const left = r.left + dx, top = r.top + dy;
      const w = clipX ? Math.max(0, Math.min(left + r.width, pr.right) - Math.max(left, pr.left)) : r.width;
      const h = clipY ? Math.max(0, Math.min(top + r.height, pr.bottom) - Math.max(top, pr.top)) : r.height;
      const pct = Math.round(((w * h) / area) * 100);
      if (pct < 50) {
        issues.push({ issue: "cut-off", element: name(el), visiblePct: pct, detail: `only ${pct}% of it shows: ${desc(p)} has overflow: hidden and cuts it off, and a touch or mouse user cannot scroll that box` });
        return;
      }
    }
    // 2. Inside a fixed bar but outside the screen: scrolling the page never brings it into view.
    const isFixed = (() => { for (let p: Element | null = el; p && p !== document.documentElement; p = p.parentElement) if (getComputedStyle(p).position === "fixed") return true; return false; })();
    if (isFixed) {
      const w = Math.max(0, Math.min(r.right, vw) - Math.max(r.left, 0));
      const h = Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0));
      const pct = Math.round(((w * h) / area) * 100);
      if (pct < 50) {
        issues.push({ issue: "off-screen", element: name(el), visiblePct: pct, detail: `only ${pct}% of it is on screen, and it sits in a fixed-position bar, so scrolling cannot bring it into view` });
        return;
      }
    }
    // 3. Covered: something else is on top of its centre (only checked when the centre is on screen).
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    if (cx >= 0 && cy >= 0 && cx < vw && cy < vh) {
      const hit = document.elementFromPoint(cx, cy);
      const label = el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null;
      const related = !hit || hit === el || el.contains(hit) || hit.contains(el) || (label && (label === hit || label.contains(hit)));
      // A fixed or sticky header on top can be scrolled away, so that is not reported.
      if (!related && (!pinned(hit) || pinned(el))) {
        issues.push({ issue: "covered", element: name(el), detail: `${desc(hit!)} sits on top of its centre, so a tap there hits that instead` });
      }
    }
  };

  const SELECTOR = "a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=checkbox], [role=tab], [role=menuitem], [tabindex]:not([tabindex='-1'])";
  const els = target ? [target] : [...document.querySelectorAll(SELECTOR)].filter(shown);
  for (const el of els) check(el);

  if (!target) {
    const html = document.documentElement, body = document.body;
    const scrollsSideways = getComputedStyle(html).overflowX !== "hidden" && getComputedStyle(body).overflowX !== "hidden";
    const extra = html.scrollWidth - vw;
    if (scrollsSideways && extra > 1) {
      // The outermost elements that stick out past the right edge.
      const wide = [...body.querySelectorAll("*")].filter((e) => {
        const r = e.getBoundingClientRect();
        const pr = e.parentElement?.getBoundingClientRect();
        return r.right > vw + 1 && (!pr || pr.right <= vw + 1);
      }).slice(0, 3);
      issues.push({ issue: "page-overflow", element: "page", detail: `the page is ${Math.round(extra)}px wider than the ${vw}px screen, so it scrolls sideways${wide.length ? `; sticking out: ${wide.map(desc).join(", ")}` : ""}` });
    }
  }
  return { url: location.href, viewport: `${vw}x${vh}`, checked: els.length, issues: issues.slice(0, 40) };
}
