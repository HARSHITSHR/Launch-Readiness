// Shared by the app window and the main process: turns bug tester results into checklist items.
(function (root) {
function crawlItems(res) {
  const items = {}, set = (n, status, note, evidence = []) => { items[n] = { status, note, evidence: evidence.slice(0, 8), source: "Bug tester" }; };
  if (!res || !res.ok) return items;
  const B = t => res.bugs.filter(b => b.type === t), ok = res.pages.filter(p => p.status && p.status < 400);
  const errs = [...B("Page error"), ...B("Broken page"), ...B("Blank page"), ...B("Broken link")];
  set(8, errs.length ? "fail" : "unclear", errs.length ? `${errs.length} page error${errs.length > 1 ? "s" : ""} or broken page${errs.length > 1 ? "s" : ""} found on ${res.pages.length} pages. Fix them, then run the test plan.` : `${ok.length} pages load without errors. Run the test plan to check the main flows.`, errs.map(b => ({ file: b.page, line: 0, text: `${b.type}: ${b.detail}` })));
  if (B("Fake data").length) set(10, "warn", "Placeholder text is visible on the live site.", B("Fake data").map(b => ({ file: b.page, line: 0, text: b.detail })));
  const links = [...B("Localhost link"), ...B("Broken link")];
  if (links.length) set(11, "fail", `${links.length} broken or localhost link${links.length > 1 ? "s" : ""} on the live site.`, links.map(b => ({ file: b.page, line: 0, text: b.detail })));
  else set(11, "pass", "No broken or localhost links found while crawling.");
  const times = ok.map(p => p.ms).sort((a, b) => a - b), med = times.length ? times[Math.floor(times.length / 2)] : 0;
  if (times.length) set(18, med > 6000 ? "fail" : med > 3000 ? "warn" : "unclear", `Pages took ${(med / 1000).toFixed(1)} seconds to load (middle value, one visitor). Confirm a load test with many users.`, B("Slow page").map(b => ({ file: b.page, line: 0, text: b.detail })));
  const phone = B("Phone layout"), noVp = ok.filter(p => p.viewport === false);
  set(19, phone.length || noVp.length ? "fail" : "unclear", phone.length || noVp.length ? `Layout problems on a phone screen${noVp.length ? "; some pages have no viewport tag" : ""}.` : "Pages fit a phone screen. Confirm testing in at least two browsers.", [...phone.map(b => ({ file: b.page, line: 0, text: b.detail })), ...noVp.map(p => ({ file: p.path, line: 0, text: "No viewport meta tag" }))]);
  const a11y = B("Accessibility"), noLang = ok.filter(p => p.lang === false);
  set(20, a11y.filter(b => b.severity === "medium").length >= 3 ? "fail" : a11y.length || noLang.length ? "warn" : "unclear", a11y.length || noLang.length ? `${a11y.length + (noLang.length ? 1 : 0)} accessibility issues found. Also check keyboard use and contrast.` : "No missing labels or alt text found. Check keyboard use and contrast.", [...a11y.map(b => ({ file: b.page, line: 0, text: b.detail })), ...(noLang.length ? [{ file: noLang[0].path, line: 0, text: "Page language (lang) not set" }] : [])]);
  const privacy = res.pages.some(p => p.legal && p.legal.privacy), terms = res.pages.some(p => p.legal && p.legal.terms);
  set(21, privacy && terms ? "unclear" : "warn", privacy && terms ? "Privacy and terms pages are linked. Confirm cookie consent if you use tracking." : `No link to ${[!privacy && "a privacy notice", !terms && "terms"].filter(Boolean).join(" or ")} found on the site.`);
  return items;
}

  const api = { crawlItems };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.LiveRules = api;
})(typeof window !== "undefined" ? window : globalThis);
