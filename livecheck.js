// Launch Readiness: checks on the live app. Read only: it never submits forms or logs in.
const { findSecrets } = require("./audit");

const UA = "PM Toolkit Launch Readiness (read only check)";
const timed = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);
async function get(url, opts = {}) {
  const r = await timed(fetch(url, { redirect: opts.redirect || "follow", headers: { "user-agent": UA } }), opts.ms || 12000);
  const text = opts.body === false ? "" : await timed(r.text(), opts.ms || 12000).catch(() => "");
  return { status: r.status, url: r.url, headers: r.headers, text: text.slice(0, 3_000_000), location: r.headers.get("location") || "" };
}
function normUrl(u) {
  let s = String(u || "").trim(); if (!s) return null;
  if (!/^https?:\/\//i.test(s)) s = "https://" + s;
  try { const x = new URL(s); return x.protocol === "http:" || x.protocol === "https:" ? x : null; } catch (e) { return null; }
}

/* ---------- probe: HTTPS, headers, exposed files, secrets in the published code ---------- */
async function probe(input) {
  const u = normUrl(input); if (!u) return { error: "That does not look like a web address." };
  const items = {}, notes = [];
  const add = (n, status, note, evidence = []) => {
    const cur = items[n]; const rank = { fail: 3, warn: 2, unclear: 1, pass: 0 };
    if (!cur) items[n] = { status, note, evidence, source: "Live check" };
    else { if (rank[status] > rank[cur.status]) cur.status = status; cur.note += " " + note; cur.evidence.push(...evidence); }
  };
  let home;
  try { home = await get(u.href); } catch (e) { return { error: `The site did not respond (${e.message === "timeout" ? "timed out" : "could not connect"}). Check the address and your internet connection.` }; }
  const final = new URL(home.url || u.href);
  const origin = final.origin;

  // 15 HTTPS and redirect from http
  let redirects = null;
  if (final.protocol === "https:") {
    try { const h = await get("http://" + final.host + "/", { redirect: "manual", body: false, ms: 8000 }); redirects = h.status >= 300 && h.status < 400 && /^https:/i.test(h.location); } catch (e) { redirects = null; }
  }
  if (final.protocol !== "https:") add(15, "fail", "The site is served without HTTPS.");
  else if (redirects === false) add(15, "warn", "HTTPS works, but the http address does not redirect to https.");
  else add(15, "pass", "HTTPS is on" + (redirects ? " and http redirects to it." : "."));

  // security headers (reported under 15, production setup)
  const H = n => home.headers.get(n) || "";
  const csp = H("content-security-policy");
  const missing = [["strict-transport-security", "HSTS"], ["x-content-type-options", "X-Content-Type-Options"], ["referrer-policy", "Referrer-Policy"]].filter(([k]) => !H(k)).map(([, l]) => l);
  if (!csp) missing.push("Content-Security-Policy");
  if (!H("x-frame-options") && !/frame-ancestors/i.test(csp)) missing.push("protection against framing (X-Frame-Options)");
  if (missing.length) add(15, missing.length >= 3 ? "warn" : "pass", `Missing security headers: ${missing.join(", ")}.`, missing.map(m => ({ file: origin, line: 0, text: `Missing header: ${m}` })));
  else add(15, "pass", "Security headers are set.");

  // 1 exposed files. Many sites answer every path with the home page, so look at the content, not the status.
  const exposed = [];
  for (const [p, looks] of [["/.env", /^\s*[A-Z][A-Z0-9_]+\s*=/m], ["/.env.local", /^\s*[A-Z][A-Z0-9_]+\s*=/m], ["/.env.production", /^\s*[A-Z][A-Z0-9_]+\s*=/m], ["/.git/config", /\[core\]/], ["/.git/HEAD", /^ref: refs\//]]) {
    try { const r = await get(origin + p, { ms: 8000 }); if (r.status === 200 && looks.test(r.text) && !/<html/i.test(r.text.slice(0, 500))) exposed.push({ file: origin + p, line: 0, text: "This file can be downloaded by anyone" }); } catch (e) { /* not reachable is good */ }
  }

  // 1 secrets in published JavaScript, and published source maps
  const scripts = [...home.text.matchAll(/<script[^>]+src=["']([^"']+)["']/gi)].map(m => { try { return new URL(m[1], final).href; } catch (e) { return null; } }).filter(s => s && s.startsWith(origin)).slice(0, 12);
  const leaked = []; let maps = 0;
  for (const s of scripts) {
    try {
      const r = await get(s, { ms: 10000 });
      findSecrets(r.text).forEach(x => leaked.push({ file: s.replace(origin, ""), line: 0, text: `${x.kind}: ${x.value} (anyone can read this in the browser)` }));
      const map = (r.text.match(/sourceMappingURL=([^\s*]+\.map)/) || [])[1];
      if (map && maps < 2) { try { const m = await get(new URL(map, s).href, { body: false, ms: 6000 }); if (m.status === 200) maps++; } catch (e) { /* ignore */ } }
    } catch (e) { /* skip */ }
  }
  if (exposed.length || leaked.length) add(1, "fail", `${exposed.length ? `${exposed.length} private file${exposed.length > 1 ? "s" : ""} can be downloaded from the live site. ` : ""}${leaked.length ? `${leaked.length} secret key${leaked.length > 1 ? "s" : ""} found in the published JavaScript. ` : ""}Rotate these keys now.`, [...exposed, ...leaked]);
  else add(1, "pass", `No private files or secret keys found on the live site (${scripts.length} script files checked).`);
  if (maps) add(1, "warn", "Source maps are published, so anyone can read your original code.", [{ file: origin, line: 0, text: "Source maps (.map files) are public" }]);

  // 13 what an unknown page returns
  try {
    const nf = await get(origin + "/this-page-does-not-exist-" + Date.now().toString(36), { ms: 8000 });
    if (nf.status >= 500 || /at \w+ \(.*:\d+:\d+\)|Traceback \(most recent call last\)|Exception in/i.test(nf.text)) add(13, "fail", "An unknown page shows a server error or a technical stack trace.", [{ file: origin + "/…", line: 0, text: `Status ${nf.status}` }]);
    else if (nf.status === 404) add(13, "pass", "Unknown pages return a proper 404 page.");
    else add(13, "warn", `Unknown pages return status ${nf.status} instead of 404.`);
  } catch (e) { /* ignore */ }

  // 11 links to localhost in the home page
  const local = [...home.text.matchAll(/https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?[^\s"'<)]*/g)].map(m => ({ file: final.pathname, line: 0, text: m[0] }));
  if (local.length) add(11, "fail", `The live home page links to localhost ${local.length} time${local.length > 1 ? "s" : ""}.`, local.slice(0, 5));

  return { ok: true, origin, items, scripts: scripts.length, notes };
}

/* ---------- page script for the bug tester: runs inside each crawled page, reads only ---------- */
const PAGE_SCRIPT = `(() => {
  const origin = location.origin, out = { title: document.title, links: [], allLinks: [], a11y: {}, fake: 0, localLinks: [], overflow: 0, text: 0, legal: { privacy: false, terms: false } };
  document.querySelectorAll("a[href]").forEach(a => {
    const h = a.getAttribute("href") || ""; if (/^(mailto|tel|javascript):|^#/.test(h)) return;
    let u; try { u = new URL(h, location.href); } catch (e) { return; }
    if (/^(localhost|127\\.0\\.0\\.1)$/.test(u.hostname) && u.origin !== origin) out.localLinks.push(u.href);
    if (/privacy/i.test(u.pathname + a.textContent)) out.legal.privacy = true;
    if (/terms|conditions/i.test(u.pathname + a.textContent)) out.legal.terms = true;
    if (u.origin === origin) { u.hash = ""; out.links.push(u.href); }
  });
  out.links = [...new Set(out.links)];
  const named = el => (el.getAttribute("aria-label") || el.getAttribute("aria-labelledby") || el.getAttribute("title") || "").trim();
  const fields = [...document.querySelectorAll("input:not([type=hidden]):not([type=submit]):not([type=button]), select, textarea")];
  out.a11y.unlabeled = fields.filter(f => !named(f) && !(f.id && document.querySelector('label[for="' + CSS.escape(f.id) + '"]')) && !f.closest("label")).map(f => f.name || f.type || f.tagName.toLowerCase()).slice(0, 10);
  out.a11y.noAlt = [...document.images].filter(i => !i.hasAttribute("alt")).map(i => (i.getAttribute("src") || "").slice(-60)).slice(0, 10);
  out.a11y.noName = [...document.querySelectorAll("button, a[href], [role=button]")].filter(b => !b.textContent.trim() && !named(b) && !b.querySelector("img[alt]:not([alt=''])")).length;
  out.a11y.lang = !!document.documentElement.getAttribute("lang");
  out.a11y.viewport = !!document.querySelector('meta[name=viewport]');
  const body = document.body ? document.body.innerText : "";
  out.text = body.trim().length;
  out.fake = (body.match(/lorem ipsum|john doe|test user|asdf|placeholder/gi) || []).length;
  out.overflow = Math.max(0, document.documentElement.scrollWidth - window.innerWidth);
  return out;
})()`;

/* ---------- crawl: a hidden window visits same site pages. Electron only. ---------- */
async function crawl(BrowserWindow, input, { maxPages = 15, onProgress = () => {} } = {}) {
  const u = normUrl(input); if (!u) return { error: "That does not look like a web address." };
  const part = "audit-" + Date.now(); // in memory session, deleted when the app closes
  const win = new BrowserWindow({ show: false, width: 1280, height: 900, webPreferences: { partition: part, sandbox: true, contextIsolation: true, nodeIntegration: false } });
  const wc = win.webContents, ses = wc.session;
  const bugs = [], pages = [], seen = new Set(), queue = [u.href];
  let current = "", mainStatus = 0;
  wc.setWindowOpenHandler(() => ({ action: "deny" }));
  wc.on("will-navigate", e => e.preventDefault());
  ses.on("will-download", e => e.preventDefault());
  wc.on("console-message", (e, level, message) => {
    const lvl = typeof level === "number" ? level : e && e.level; const msg = typeof message === "string" ? message : e && e.message;
    if ((lvl === 3 || lvl === "error") && !/^Failed to load resource/.test(String(msg))) bugs.push({ type: "Page error", page: current, detail: String(msg).slice(0, 220), severity: "high" });
  });
  ses.webRequest.onCompleted(d => { if (d.resourceType === "mainFrame") { mainStatus = d.statusCode; return; } if (d.statusCode >= 400 && d.resourceType !== "mainFrame" && !/favicon/.test(d.url)) bugs.push({ type: "Failed request", page: current, detail: `${d.statusCode} ${d.method} ${d.url.slice(0, 160)}`, severity: d.statusCode >= 500 ? "high" : "medium" }); });
  ses.webRequest.onErrorOccurred(d => { if (d.resourceType !== "mainFrame" && !/ERR_ABORTED|ERR_BLOCKED/.test(d.error)) bugs.push({ type: "Failed request", page: current, detail: `${d.error} ${d.url.slice(0, 160)}`, severity: "medium" }); });
  try {
    while (queue.length && pages.length < maxPages) {
      const url = queue.shift(); if (seen.has(url)) continue; seen.add(url); current = new URL(url).pathname || "/";
      onProgress({ page: current, done: pages.length, total: Math.min(maxPages, pages.length + queue.length + 1) });
      mainStatus = 0; const t0 = Date.now();
      try { await timed(win.loadURL(url), 25000); } catch (e) { if (!mainStatus) { bugs.push({ type: "Broken page", page: current, detail: `Did not load: ${e.message === "timeout" ? "took over 25 seconds" : e.message.slice(0, 120)}`, severity: "high" }); pages.push({ path: current, status: 0, ms: Date.now() - t0 }); continue; } }
      const ms = Date.now() - t0, status = mainStatus;
      await new Promise(r => setTimeout(r, 800));
      let info = {}; try { info = await timed(wc.executeJavaScript(PAGE_SCRIPT, true), 8000); } catch (e) { info = {}; }
      if (status >= 400) bugs.push({ type: "Broken link", page: current, detail: `Page returns ${status}`, severity: "high" });
      if (ms > 6000) bugs.push({ type: "Slow page", page: current, detail: `Took ${(ms / 1000).toFixed(1)} seconds to load`, severity: "medium" });
      if (info.text === 0) bugs.push({ type: "Blank page", page: current, detail: "The page shows no text after loading", severity: "high" });
      const a = info.a11y || {};
      if ((a.unlabeled || []).length) bugs.push({ type: "Accessibility", page: current, detail: `${a.unlabeled.length} form field${a.unlabeled.length > 1 ? "s" : ""} with no label: ${a.unlabeled.join(", ")}`, severity: "medium" });
      if ((a.noAlt || []).length) bugs.push({ type: "Accessibility", page: current, detail: `${a.noAlt.length} image${a.noAlt.length > 1 ? "s" : ""} with no alt text`, severity: "low" });
      if (a.noName) bugs.push({ type: "Accessibility", page: current, detail: `${a.noName} button${a.noName > 1 ? "s" : ""} or link${a.noName > 1 ? "s" : ""} with no readable name`, severity: "low" });
      if (info.fake) bugs.push({ type: "Fake data", page: current, detail: `${info.fake} placeholder word${info.fake > 1 ? "s" : ""} on the page (such as lorem ipsum)`, severity: "medium" });
      (info.localLinks || []).slice(0, 3).forEach(l => bugs.push({ type: "Localhost link", page: current, detail: l, severity: "high" }));
      pages.push({ path: current, status, ms, title: info.title || "", lang: a.lang, viewport: a.viewport, legal: info.legal || {} });
      (info.links || []).forEach(l => { if (!seen.has(l) && !queue.includes(l) && !/\.(pdf|zip|png|jpe?g|gif|svg|webp|mp4|csv|xlsx?)$/i.test(l) && !/logout|signout|sign-out|delete|remove/i.test(l)) queue.push(l); });
    }
    // phone layout on the first pages
    const mobile = [];
    wc.enableDeviceEmulation({ screenPosition: "mobile", screenSize: { width: 390, height: 844 }, viewSize: { width: 390, height: 844 }, deviceScaleFactor: 2, viewPosition: { x: 0, y: 0 }, scale: 1 });
    win.setSize(390, 844);
    for (const p of pages.filter(x => x.status && x.status < 400).slice(0, 4)) {
      current = p.path;
      try { await timed(win.loadURL(new URL(p.path, u.origin).href), 20000); await new Promise(r => setTimeout(r, 600)); const info = await timed(wc.executeJavaScript(PAGE_SCRIPT, true), 8000); mobile.push({ path: p.path, overflow: info.overflow || 0 }); if (info.overflow > 8) bugs.push({ type: "Phone layout", page: p.path, detail: `Content is ${info.overflow}px wider than a phone screen, so it scrolls sideways`, severity: "medium" }); } catch (e) { /* skip */ }
    }
    let shot = ""; try { const img = await wc.capturePage(); shot = img.resize({ width: 300 }).toDataURL(); } catch (e) { shot = ""; }
    return { ok: true, pages, mobile, bugs: dedupe(bugs), shot };
  } finally { try { win.destroy(); await ses.clearStorageData(); } catch (e) { /* ignore */ } }
}
function dedupe(bugs) { const seen = new Set(); return bugs.filter(b => { const k = b.type + b.page + b.detail; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 80); }

const { crawlItems } = require("./renderer/liverules.js");
module.exports = { probe, crawl, crawlItems, PAGE_SCRIPT, normUrl };
