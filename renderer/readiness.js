{
const { $, esc, similar, inText, store } = PMT;
const API = window.specAgent || {};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const RANK = { fail: 3, warn: 2, unclear: 1, pass: 0 };

/* ---------- the 26 item launch checklist ---------- */
const GROUPS = ["Security", "Correctness", "Reliability", "Product and compliance", "People and process"];
const ITEMS = [
  [1, 0, "No secrets in code, repo or frontend; exposed keys rotated", 1],
  [2, 0, "Users cannot access other users' data", 1],
  [3, 0, "Database rules (row level security) are on", 1],
  [4, 0, "Server side input validation and safe file uploads"],
  [5, 0, "Dependencies audited, unknown packages removed"],
  [6, 0, "Admin pages and actions blocked for normal users", 1],
  [7, 0, "Sessions expire, logout works, tokens stored safely"],
  [8, 1, "All main user flows tested end to end"],
  [9, 1, "Edge cases tested: empty states, bad input, failed calls, double clicks"],
  [10, 1, "Tested with realistic data, no fake data left"],
  [11, 1, "Emails and notifications delivered, links point to production"],
  [12, 2, "Database backups in place and restore tested", 1, "Where are backups kept, and when did you last test a restore?"],
  [13, 2, "Friendly error messages and error logging"],
  [14, 2, "Rate limits and cost caps on paid or AI APIs"],
  [15, 2, "Staging and production separated, HTTPS on, rollback plan ready", 0, "Is staging separate from production, and how do you roll back a bad release?"],
  [16, 2, "Production config used: no debug mode, no test accounts"],
  [17, 2, "Uptime monitoring and error alerts set up", 0, "Which tool watches uptime, and who gets the alert?"],
  [18, 2, "Performance checked under load", 0, "Was the app tested with many users at once? With what tool and result?"],
  [19, 3, "Tested on mobile and at least two browsers", 0, "Which phones and browsers did you test on?"],
  [20, 3, "Basic accessibility: keyboard use, contrast, labeled fields", 0, "Did you check the app with only a keyboard, and check text contrast?"],
  [21, 3, "Privacy notice, terms and cookie consent if public", 0, "Where are the privacy notice and terms, and is cookie consent needed?"],
  [22, 3, "Personal data access limited to those who need it", 0, "Who on the team can see customer data, and is that list reviewed?"],
  [23, 4, "Code in version control, reviewed by a second person or fresh AI session", 0, "Who reviewed the code before launch?"],
  [24, 4, "README covering deployment, secrets location and owners"],
  [25, 4, "Pilot group chosen, feedback channel open", 0, "Who is in the pilot group, and where do they send feedback?"],
  [26, 4, "Rollback trigger defined and a named person on call for week one", 1, "What will make you roll back, and who is on call in week one?"]
].map(([n, g, t, crit, q]) => ({ n, g, t, crit: !!crit, q: q || "" }));
const CRITICAL = ITEMS.filter(i => i.crit).map(i => i.n);
const ST = { pass: ["Pass", "hi"], warn: ["Needs work", "mid"], fail: ["Fail", "lo"], unconfirmed: ["Unconfirmed", "mid"], na: ["Not needed", ""] };

/* ---------- premortem panel ---------- */
const PANEL = [
  { id: "customer", name: "Sceptical customer", short: "Customer", lens: "You are a real end user. Would you adopt it, trust it and understand it? What would make you stop using it?", on: true },
  { id: "support", name: "Support lead", short: "Support", lens: "Think about confused users, ticket volume, edge cases, refunds and what support cannot answer.", on: true },
  { id: "eng", name: "Engineering and reliability", short: "Engineering", lens: "Think about scale, dependencies, data quality, failure modes, rollout and on call load.", on: true },
  { id: "security", name: "Security and privacy", short: "Security", lens: "Think about personal data, permissions, abuse, leaks and data protection obligations.", on: true },
  { id: "legal", name: "Legal and compliance", short: "Legal", lens: "Think about contracts, regulation, claims made to customers, consent and terms.", on: true },
  { id: "finance", name: "Finance", short: "Finance", lens: "Think about cost, pricing, return on investment, unit economics and budget overruns.", on: true },
  { id: "ops", name: "Operations", short: "Operations", lens: "Think about processes, training, handoffs between teams and who does the work day to day.", on: false },
  { id: "competitor", name: "Competitor strategist", short: "Competitor", lens: "Think about how a rival responds, copies or undercuts this, and whether it is differentiated.", on: false }
];
const VERDICT = { go: ["Go", "hi"], go_with_conditions: ["Go with conditions", "mid"], no_go: ["No go", "lo"] };
const STEPS = { product: 1, audit: 2, checks: 3, panel: 4, run: 4, done: 5 };
const TASKS = [["scan", "Code scan", "secrets, database rules, packages, debug mode, README"], ["review", "AI code review", "the riskiest files, one by one"], ["probe", "Live check", "HTTPS, headers, exposed files, keys in published code"], ["crawl", "Bug tester", "visits up to 15 pages: errors, broken links, phone layout, labels"], ["tests", "Test plan agent", "main flows and edge cases for you to run"]];

let S;
function reset(mode) {
  S = { mode, stage: "product", prd: "", context: "", folder: "", url: "", own: false,
    scan: null, probe: null, crawl: null, ai: null, tests: [], testRes: {}, pm: {}, task: {}, crawlNote: "",
    panel: PANEL.filter(p => p.on).map(p => p.id), progress: {}, raw: [], risks: [], chair: null, final: null,
    err: null, retry: null, tab: "ready", checked: {}, toast: "", formErr: "" };
}

/* ---------- code: combine every source into one checklist ---------- */
function aiItems() {
  const out = {}; if (!S.ai) return out;
  const files = S.ai.files.length;
  [2, 4, 6, 7, 14].forEach(n => {
    const f = S.ai.findings.filter(x => x.item === n);
    if (f.length) out[n] = { status: f.some(x => x.status === "fail") ? "fail" : "warn", note: f.map(x => x.issue).join(" "), evidence: f.map(x => ({ file: x.file, line: 0, text: `${x.quote}  →  Fix: ${x.fix}` })), source: "AI review" };
    else if (files) out[n] = { status: n === 14 ? "unclear" : "pass", note: `No problem found in the ${files} riskiest files (not a guarantee).`, evidence: [], source: "AI review" };
  });
  return out;
}
function testItems() {
  const out = {}; if (!S.tests.length) return out;
  [[8, "main"], [9, "edge"]].forEach(([n, kind]) => {
    const t = S.tests.map((x, i) => ({ ...x, r: S.testRes[i] })).filter(x => (x.kind === "edge" ? "edge" : "main") === kind);
    if (!t.length) return;
    const failed = t.filter(x => x.r === "fail"), run = t.filter(x => x.r === "pass" || x.r === "fail");
    out[n] = { status: failed.length ? "fail" : run.length === t.length ? "pass" : "unclear", note: failed.length ? `${failed.length} of ${t.length} tests failed.` : `${run.length} of ${t.length} tests run${run.length === t.length ? ", all passed" : ""}.`, evidence: failed.map(x => ({ file: "Test plan", line: 0, text: `${x.title}: expected ${x.expected}` })), source: "Test plan" };
  });
  return out;
}
function sourcesFor() {
  const crawlI = S.crawl && S.crawl.ok ? LIVE.crawlItems(S.crawl) : {};
  const all = [S.scan && S.scan.items, S.probe && S.probe.items, crawlI, aiItems(), testItems()].filter(Boolean);
  const by = {}; ITEMS.forEach(i => { by[i.n] = all.map(src => src[i.n]).filter(Boolean); });
  return by;
}
const conclusive = list => list.some(s => s.status !== "unclear");
function needsPM(item, list) { return !!item.q || !conclusive(list); }
function combine() {
  const by = sourcesFor(), out = {};
  ITEMS.forEach(item => {
    const list = by[item.n], pm = S.pm[item.n] || {}, worst = list.reduce((w, s) => RANK[s.status] > RANK[w] ? s.status : w, "pass");
    const askPM = needsPM(item, list), pmDone = pm.a === "done" && (pm.ev || "").trim().length >= 3;
    let status;
    if (worst === "fail") status = "fail";
    else if (askPM && pm.a === "no") status = "fail";
    else if (askPM && pm.a === "na") status = "na";
    else if (worst === "warn") status = "warn";
    else if (askPM) status = pmDone ? "pass" : "unconfirmed";
    else status = list.some(s => s.status === "pass") ? "pass" : "unconfirmed";
    out[item.n] = { ...item, status, sources: list, pm, askPM, toolFail: worst === "fail" };
  });
  const applicable = Object.values(out).filter(i => i.status !== "na");
  const score = applicable.length ? Math.round(100 * applicable.reduce((s, i) => s + (i.status === "pass" ? 1 : i.status === "warn" ? 0.5 : 0), 0) / applicable.length) : 0;
  return { items: out, score, criticalFail: CRITICAL.filter(n => out[n].status === "fail"), criticalOpen: CRITICAL.filter(n => out[n].status === "unconfirmed"), fails: Object.values(out).filter(i => i.status === "fail") };
}
function bugList() {
  const b = (S.crawl && S.crawl.ok ? S.crawl.bugs : []).map(x => ({ ...x, src: "Bug tester" }));
  S.tests.forEach((t, i) => { if (S.testRes[i] === "fail") b.unshift({ type: "Failed test", page: t.kind === "edge" ? "Edge case" : "Main flow", detail: `${t.title}. Expected: ${t.expected}`, severity: "high", src: "Test plan" }); });
  return b;
}

/* ---------- premortem merge and scoring (unchanged rules) ---------- */
function build(raw) {
  const list = [];
  raw.forEach(({ who, r }) => {
    const L = clamp(Math.round(Number(r.likelihood) || 3), 1, 5), I = clamp(Math.round(Number(r.impact) || 3), 1, 5);
    const quote = String(r.quote || "").trim();
    const item = { title: String(r.title || "Unnamed risk").trim(), story: String(r.story || "").trim(), L, I, signal: String(r.early_signal || "").trim(), mitigation: String(r.mitigation || "").trim(), owner: String(r.owner || "Product").trim(), quote, verified: quote ? inText(quote, S.prd) : false, gap: !quote, by: [who] };
    const twin = list.find(x => similar(x.title + " " + x.story, item.title + " " + item.story) >= 0.6 || similar(x.title, item.title) >= 0.7);
    if (twin) { if (!twin.by.includes(who)) twin.by.push(who); twin.L = Math.max(twin.L, L); twin.I = Math.max(twin.I, I); if (!twin.verified && item.verified) { twin.quote = item.quote; twin.verified = true; twin.gap = false; } }
    else list.push(item);
  });
  list.forEach(x => { x.score = x.L * x.I; });
  list.sort((a, b) => b.score - a.score || b.by.length - a.by.length);
  list.forEach((x, i) => { x.id = "R" + (i + 1); });
  return list;
}
const zone = s => s >= 15 ? "lo" : s >= 8 ? "mid" : "hi";
const nameOf = id => (PANEL.find(p => p.id === id) || {}).short || id;
function auditSummary(f) {
  const lines = Object.values(f.items).filter(i => i.status === "fail" || i.status === "warn").map(i => `Item ${i.n} (${i.t}): ${i.status.toUpperCase()}. ${i.sources.filter(s => s.status === "fail" || s.status === "warn").map(s => s.note).join(" ")}`);
  const bugs = bugList().filter(b => b.severity === "high").slice(0, 6).map(b => `Bug on ${b.page}: ${b.type}, ${b.detail}`);
  return [`Launch readiness score ${f.score}%.`, ...lines, ...bugs].join("\n").slice(0, 3500);
}

/* ---------- views ---------- */
function render() {
  $("app").innerHTML = (S.mode === "demo" ? `<div class="notice info">You're watching a recorded example: a vibecoded Next.js and Supabase app before launch. <button class="link" data-act="exitDemo">Exit example</button></div>` : "") +
    PMT.stepper(["Product", "Audit", "Your checks", "Premortem", "Verdict"], STEPS[S.stage]) + `<div class="panel">${({ product, audit, checks, panel, run, done })[S.stage]()}</div>`;
}
function product() {
  const last = store.get("pmt_last_prd", null);
  return `${PMT.banner()}<h1>Is your product ready to launch?</h1>
  <p class="lead">Launch Readiness audits the real product, tests it for bugs, asks you for the proof no tool can see, then a panel of AI reviewers imagines the launch failed. You get a 26 point readiness checklist, a bug list and a go or no go verdict.</p>
  ${last ? `<div class="notice info">Your latest Spec Agent PRD is ready: <b>${esc(last.title)}</b>. <button class="link" data-act="useSpec">Use it</button></div>` : ""}
  <div class="field"><label class="field-label" for="prd">1. Your PRD or launch plan</label><textarea id="prd" data-f="prd" style="min-height:170px" placeholder="Paste the plan here">${esc(S.prd)}</textarea></div>
  <div class="field"><span class="field-label">2. Project folder (optional)</span><div class="row"><button class="btn quiet" data-act="pickFolder">${S.folder ? "Change folder" : "Choose the project folder"}</button><span class="small ${S.folder ? "" : "muted"}" style="word-break:break-all">${S.folder ? esc(S.folder) : "Not chosen. Code checks become questions for you."}</span>${S.folder ? `<button class="link small" data-act="clearFolder">Remove</button>` : ""}</div>
  <p class="small muted" style="margin:6px 0 0">Works best with Next.js or React and Supabase, the usual stack from Lovable, Bolt, v0 and Cursor. Files are read on this computer and never uploaded.</p></div>
  <div class="field"><label class="field-label" for="url">3. Live or staging address (optional)</label><input type="text" id="url" data-f="url" placeholder="https://your-app.vercel.app" value="${esc(S.url)}">
  <label class="small" style="display:flex;gap:8px;align-items:center;margin-top:8px"><input type="checkbox" data-act="own" ${S.own ? "checked" : ""}> I own this site or have permission to test it. The check only reads pages; it never submits forms or logs in.</label></div>
  <div class="field"><label class="field-label" for="ctx">Launch context (optional)</label><input type="text" id="ctx" data-f="context" placeholder="For example: pilot with 3 plants on 2 December, team of 2" value="${esc(S.context)}"></div>
  ${S.formErr ? `<div class="notice warn">${esc(S.formErr)}</div>` : ""}
  <div class="row actions"><button class="btn" data-act="startAudit">Start the audit</button><button class="btn quiet" data-act="sample">Use the sample PRD</button></div>
  <p class="small muted" style="margin-top:14px">This is a readiness check, not a full security audit or penetration test. <button class="link small" data-act="demo">Watch a recorded example</button></p>`;
}
function audit() {
  const running = TASKS.some(([k]) => S.task[k]?.state === "work");
  const f = combine(), counts = { fail: 0, warn: 0 };
  Object.values(f.items).forEach(i => { if (counts[i.status] !== undefined) counts[i.status]++; });
  return `<h1>${running ? "Auditing your product" : S.err ? "The audit stopped" : "Audit finished"}</h1><p class="lead">${running ? "Each check runs on this computer. The AI review takes about a minute per file on a laptop." : "Here is what the tools found. Next, confirm the things no tool can see."}</p>
  <ul class="checks">${TASKS.map(([k, label, what]) => { const t = S.task[k] || {}; return `<li><span class="ic ${S.err && t.state === "work" ? "" : t.state === "skip" ? "" : t.state || ""}"></span><div><div class="${t.state ? "" : "pending"}"><b>${label}</b> · ${what}</div>${t.note ? `<div class="sub">${esc(t.note)}</div>` : ""}</div></li>`; }).join("")}</ul>
  ${S.err ? `<div class="notice bad">${esc(S.err)}<div class="row"><button class="btn quiet" data-act="retry">Try again</button><button class="link" data-act="restart">Start over</button></div></div>` : ""}
  ${!running && !S.err ? `<div class="summary" style="grid-template-columns:repeat(3,minmax(0,1fr))"><span><strong>${counts.fail}</strong>items failed</span><span><strong>${counts.warn}</strong>need work</span><span><strong>${bugList().length}</strong>bugs found</span></div>
  ${f.fails.slice(0, 4).map(i => itemCard(i, true)).join("")}
  <div class="row actions"><button class="btn" data-act="toChecks">Next: your checks</button></div>` : ""}`;
}
function checks() {
  const f = combine(), ask = Object.values(f.items).filter(i => i.askPM && !i.toolFail);
  const open = ask.filter(i => !(S.pm[i.n] || {}).a).length;
  return `<h1>Confirm what no tool can see</h1><p class="lead">Run the test plan, then answer each question with proof: a link, a tool name, a person. A yes without proof counts as unconfirmed.</p>
  ${S.tests.length ? `<h2>Test plan <span class="muted small">(${Object.keys(S.testRes).length} of ${S.tests.length} run)</span></h2>${S.tests.map((t, i) => `<div class="req"><div class="req-head"><b>T${i + 1}</b><span class="tag ${t.kind === "edge" ? "" : "must"}">${t.kind === "edge" ? "Edge case" : "Main flow"}</span><span style="flex:1"></span>${chips("test", i, S.testRes[i], [["pass", "Pass"], ["fail", "Fail"], ["skip", "Skip"]])}</div><div><b>${esc(t.title)}</b></div><div class="small" style="white-space:pre-line;margin-top:4px">${esc(t.steps)}</div><div class="small muted" style="margin-top:4px"><b>Expected:</b> ${esc(t.expected)}</div></div>`).join("")}` : ""}
  <h2>Your checks <span class="muted small">(${open} unanswered)</span></h2>
  ${ask.map(i => { const p = S.pm[i.n] || {}, hint = i.sources.filter(s => s.status !== "unclear" || s.note).map(s => `${s.source}: ${s.note}`).join(" "); return `<div class="req ${i.crit ? "flag" : ""}"><div class="req-head"><b>${i.n}</b>${i.crit ? `<span class="tag" style="background:var(--bad-soft);color:var(--bad)">Critical</span>` : ""}<span class="tag">${GROUPS[i.g]}</span><span style="flex:1"></span>${chips("pm", i.n, p.a, [["done", "Done"], ["no", "Not yet"], ["na", "Not needed"]])}</div>
    <div><b>${esc(i.q || "Confirm: " + i.t)}</b></div>${i.q ? `<div class="small muted">${esc(i.t)}</div>` : ""}${hint ? `<div class="small" style="margin-top:4px;color:var(--muted)">${esc(hint)}</div>` : ""}
    ${p.a === "done" ? `<input type="text" data-ev="${i.n}" placeholder="Proof: a link, tool name, person or date" value="${esc(p.ev || "")}" style="margin-top:8px">` : ""}</div>`; }).join("")}
  <div class="row actions">${S.chair ? `<button class="btn" data-act="reverdict">Update the verdict</button>` : `<button class="btn" data-act="toPanel">Next: the premortem panel</button>`}<button class="btn quiet" data-act="backAudit">Back to the audit</button></div>`;
}
const chips = (kind, id, val, opts) => `<span class="chips" role="radiogroup">${opts.map(([v, l]) => `<button type="button" role="radio" aria-checked="${val === v}" class="${val === v ? "on " + v : ""}" data-act="chip" data-kind="${kind}" data-id="${id}" data-v="${v}">${l}</button>`).join("")}</span>`;
function panel() {
  return `<h1>Choose your review panel</h1><p class="lead">Each reviewer is a separate agent with one point of view, and none sees the others' answers. They get your plan and the audit findings. About a minute each on a laptop.</p>
  <div class="scen">${PANEL.map(p => `<button data-act="toggle" data-id="${p.id}" aria-pressed="${S.panel.includes(p.id)}" class="${S.panel.includes(p.id) ? "on" : ""}"><span class="tag">${S.panel.includes(p.id) ? "✓ On the panel" : "Off"}</span><b>${esc(p.name)}</b><span>${esc(p.lens)}</span></button>`).join("")}</div>
  <div class="row actions"><button class="btn" data-act="start" ${S.panel.length < 2 ? "disabled" : ""}>Run the premortem with ${S.panel.length} reviewers</button><button class="btn quiet" data-act="backChecks">Back</button></div>`;
}
function run() {
  const rows = S.panel.map(id => { const p = S.progress[id] || {}; return `<li><span class="ic ${S.err && p.state === "work" ? "" : p.state || ""}"></span><div><div class="${p.state ? "" : "pending"}"><b>${esc(nameOf(id))} reviewer</b> · ${p.state === "done" ? `${p.n} risk${p.n === 1 ? "" : "s"} found` : p.state === "work" ? "imagining the failure..." : "waiting"}</div></div></li>`; }).join("");
  const m = S.progress._merge || {}, c = S.progress._chair || {};
  return `<h1>The panel is reviewing your launch</h1><p class="lead">${S.mode === "demo" ? "Recorded example, so this moves fast." : "Each reviewer works on its own. This takes a few minutes on a laptop."}</p>
  <ul class="checks">${rows}
  <li><span class="ic ${m.state || ""}"></span><div><div class="${m.state ? "" : "pending"}"><b>App checks</b> · verify quotes, find gaps, merge duplicates, score</div>${m.note ? `<div class="sub">${esc(m.note)}</div>` : ""}</div></li>
  <li><span class="ic ${S.err && c.state === "work" ? "" : c.state || ""}"></span><div><div class="${c.state ? "" : "pending"}"><b>Chair agent</b> · blockers and the verdict</div></div></li></ul>
  ${S.err ? `<div class="notice bad">${esc(S.err)}<div class="row"><button class="btn quiet" data-act="retry">Try again</button><button class="link" data-act="restart">Start over</button></div></div>` : ""}`;
}
function itemCard(i, compact) {
  const st = ST[i.status], ev = i.sources.flatMap(s => s.evidence.map(e => ({ ...e, src: s.source })));
  return `<div class="req ${i.status === "fail" ? "bad" : i.status === "warn" || i.status === "unconfirmed" ? "flag" : ""}"><div class="req-head"><b>${i.n}</b><span class="pill ${st[1]}">${st[0]}</span>${i.crit ? `<span class="tag" style="background:var(--bad-soft);color:var(--bad)">Critical</span>` : ""}${[...new Set(i.sources.map(s => s.source))].map(s => `<span class="tag">${s}</span>`).join("")}${i.pm.a ? `<span class="tag">You</span>` : ""}</div>
  <div><b>${esc(i.t)}</b></div>
  ${i.sources.filter(s => s.note).map(s => `<div class="small" style="margin-top:4px">${esc(s.note)}</div>`).join("")}
  ${i.pm.a ? `<div class="small" style="margin-top:4px"><b>You:</b> ${i.pm.a === "done" ? "Done" : i.pm.a === "no" ? "Not yet" : "Not needed"}${i.pm.ev ? `, ${esc(i.pm.ev)}` : i.pm.a === "done" ? " (no proof given)" : ""}</div>` : ""}
  ${ev.length ? `<ul class="evid">${ev.slice(0, compact ? 3 : 8).map(e => `<li><code>${esc(e.file)}${e.line ? ":" + e.line : ""}</code> ${esc(e.text)}</li>`).join("")}${ev.length > (compact ? 3 : 8) ? `<li class="muted">and ${ev.length - (compact ? 3 : 8)} more</li>` : ""}</ul>` : ""}</div>`;
}
function riskCard(r, compact) {
  return `<div class="req ${r.score >= 15 ? "flag" : ""}"><div class="req-head"><b>${r.id}</b><span class="pill ${zone(r.score)}">Score ${r.score}</span><span class="tag">Likelihood ${r.L} · Impact ${r.I}</span>${r.by.length > 1 ? `<span class="tag must">Raised by ${r.by.length} reviewers</span>` : ""}${r.gap ? `<span class="tag" style="background:var(--warn-soft);color:var(--warn)">Gap: not in the plan</span>` : ""}</div>
  <div><b>${esc(r.title)}.</b> ${esc(r.story)}</div>
  ${compact ? "" : `<div class="from ${r.verified ? "ok" : r.gap ? "" : "no"}">${r.verified ? `Plan says: “${esc(r.quote)}”` : r.gap ? "The plan doesn't mention this." : `Quote not found in the plan: “${esc(r.quote)}”`}</div>
  <div class="small" style="margin-top:6px"><b>Mitigation:</b> ${esc(r.mitigation)} <span class="muted">(${esc(r.owner)})</span></div>
  <div class="small muted"><b>Early warning:</b> ${esc(r.signal)} · Raised by ${r.by.map(nameOf).join(", ")}</div>`}</div>`;
}
function done() {
  const F = S.final, ch = S.chair || {}, v = VERDICT[F.verdict], R = S.risks, bugs = bugList();
  const tabs = [["ready", "Readiness checklist"], ["bugs", `Bugs (${bugs.length})`], ["risks", `Risks (${R.length})`], ["fix", `Fix list (${fixList().length})`], ["watch", "Watch list"]];
  return `<div class="hero"><div class="hero-score ${v[1]}" style="font-size:17px;text-align:center;width:auto;min-width:130px;padding:12px 18px;line-height:1.25">${v[0]}</div><div><h1 style="margin:0 0 4px">Launch readiness ${F.score}%</h1>
  <p class="muted" style="margin:0">${F.fails.length} failed · ${F.criticalFail.length} critical · ${bugs.length} bugs · ${R.length} risks from ${S.panel.length} reviewers</p>
  <p style="margin:8px 0 0">${esc(F.why)}</p></div></div>
  <div class="ready-bar">${GROUPS.map((g, gi) => { const it = Object.values(F.items).filter(i => i.g === gi); return `<div><span class="small muted">${g}</span><div class="segs">${it.map(i => `<i class="s-${i.status}" title="${i.n}. ${esc(i.t)}: ${ST[i.status][0]}"></i>`).join("")}</div></div>`; }).join("")}</div>
  <div class="tabs" role="tablist">${tabs.map(([k, t]) => `<button class="tab" role="tab" aria-selected="${S.tab === k}" data-act="tab" data-k="${k}">${t}</button>`).join("")}</div>
  <div style="margin-top:16px">${({ ready: readyTab, bugs: bugsTab, risks: risksTab, fix: fixTab, watch: watchTab })[S.tab](F, ch)}</div>
  <div class="export"><div class="row"><button class="btn" data-act="dlPdf">Download PDF</button><button class="btn quiet" data-act="dlDocx">Download Word</button><button class="btn quiet" data-act="dlCsv">Fix list for Jira (CSV)</button></div><p class="toast" id="toast" style="margin:10px 0 0">${esc(S.toast)}</p>
  <p style="margin-top:16px"><button class="link" data-act="editChecks">Update your checks</button> · <button class="link" data-act="restart">Check another launch</button></p></div>`;
}
function readyTab(F) {
  return GROUPS.map((g, gi) => `<h2>${g}</h2>${Object.values(F.items).filter(i => i.g === gi).map(i => itemCard(i, false)).join("")}`).join("") +
    (S.ai && S.ai.unverified.length ? `<h2>Not counted</h2><p class="muted small">The AI review reported these, but its quote was not found in the file, so the app did not count them.</p><ul class="clean">${S.ai.unverified.map(x => `<li class="small"><code>${esc(x.file)}</code> item ${x.item}: ${esc(x.issue)}</li>`).join("")}</ul>` : "") +
    (S.scan && S.scan.reviewSkipped && S.scan.reviewSkipped.length ? `<p class="small muted">Files not reviewed by the AI: ${S.scan.reviewSkipped.map(esc).join(", ")}</p>` : "");
}
function bugsTab() {
  const b = bugList();
  if (!b.length) return `<p class="muted">${S.crawl && S.crawl.ok ? `No bugs found on ${S.crawl.pages.length} pages.` : "The bug tester did not run. Add a live or staging address to use it."}</p>`;
  const sev = { high: "lo", medium: "mid", low: "" };
  return `${S.crawl && S.crawl.ok ? `<p class="muted small">The bug tester visited ${S.crawl.pages.length} pages and checked ${S.crawl.mobile ? S.crawl.mobile.length : 0} on a phone sized screen.</p>` : ""}<table><thead><tr><th>Severity</th><th>Type</th><th>Where</th><th>What happened</th></tr></thead><tbody>${b.map(x => `<tr><td><span class="pill ${sev[x.severity]}">${x.severity}</span></td><td>${esc(x.type)}</td><td><code>${esc(x.page)}</code></td><td>${esc(x.detail)}</td></tr>`).join("")}</tbody></table>`;
}
function risksTab(F, ch) {
  const cells = [];
  for (let I = 5; I >= 1; I--) for (let L = 1; L <= 5; L++) { const here = S.risks.filter(r => r.L === L && r.I === I); cells.push(`<div class="hm z-${zone(L * I)}" title="Likelihood ${L}, impact ${I}">${here.map(r => `<span class="hm-chip">${r.id}</span>`).join("")}</div>`); }
  const blockers = (ch.blockers || []).filter(id => S.risks.some(r => r.id === id));
  return `<div class="pm-grid"><div><h2 style="margin-top:0">Heat map</h2><div class="heat"><div class="hm-y">Impact →</div><div class="hm-cells">${cells.join("")}</div><div></div><div class="hm-x">Likelihood →</div></div></div>
  <div><h2 style="margin-top:0">Risk blockers</h2>${blockers.length ? blockers.map(id => riskCard(S.risks.find(r => r.id === id), true)).join("") : `<p class="muted">The Chair found no risk blockers.</p>`}
  ${(ch.conditions || []).length ? `<h3 style="margin-top:14px">Chair's conditions to launch</h3><ul class="clean">${ch.conditions.map(c => `<li>${esc(c)}</li>`).join("")}</ul>` : ""}</div></div>
  <h2>Risk register</h2>${S.risks.map(r => riskCard(r, false)).join("")}`;
}
function fixList() {
  const F = S.final, out = [];
  Object.values(F.items).filter(i => i.status === "fail" || i.status === "warn" || i.status === "unconfirmed").sort((a, b) => (b.crit - a.crit) || (RANK[b.status] || 1) - (RANK[a.status] || 1)).forEach(i => out.push({ id: "C" + i.n, text: i.status === "unconfirmed" ? `Confirm and record proof: ${i.t}` : `${i.t}. ${i.sources.filter(s => s.status === "fail" || s.status === "warn").map(s => s.note).join(" ")}`.trim(), owner: i.g === 0 || [5, 13, 14, 16].includes(i.n) ? "Engineering" : "Product", prio: i.crit && i.status === "fail" ? "Highest" : i.status === "fail" ? "High" : "Medium" }));
  bugList().filter(b => b.severity === "high").forEach((b, k) => out.push({ id: "B" + (k + 1), text: `Fix ${b.type.toLowerCase()} on ${b.page}: ${b.detail}`, owner: "Engineering", prio: "High" }));
  (S.chair?.blockers || []).map(id => S.risks.find(r => r.id === id)).filter(Boolean).forEach(r => out.push({ id: r.id, text: r.mitigation, owner: r.owner, prio: "High" }));
  return out;
}
function fixTab() {
  return `<p class="muted small">Everything to fix before launch, most serious first. Ticks are kept while this screen is open.</p><ul class="checklist">${fixList().map(x => `<li><label><input type="checkbox" data-act="tick" data-id="${x.id}" ${S.checked[x.id] ? "checked" : ""}> <span><b>${esc(x.text)}</b><br><span class="small muted">${x.id} · ${esc(x.owner)} · ${x.prio}</span></span></label></li>`).join("")}</ul>`;
}
function watchList() { const w = (S.chair?.watch || []).filter(x => x && x.signal); return w.length ? w : S.risks.slice(0, 5).filter(r => r.signal).map(r => ({ signal: r.signal, threshold: "", action: r.mitigation })); }
function watchTab() { return `<p class="muted small">Watch these in the first weeks after launch.</p><table><thead><tr><th>Signal</th><th>Threshold</th><th>If crossed</th></tr></thead><tbody>${watchList().map(w => `<tr><td>${esc(w.signal)}</td><td>${esc(w.threshold || "Agree with the team")}</td><td>${esc(w.action)}</td></tr>`).join("")}</tbody></table>`; }

/* ---------- live run: audit ---------- */
const setTask = (k, state, note) => { S.task[k] = { state, note: note ?? S.task[k]?.note }; render(); };
async function runAudit() {
  S.stage = "audit"; S.err = null; render();
  try {
    if (!S.task.scan || S.task.scan.state === "work") {
      if (!S.folder) setTask("scan", "skip", "Skipped: no project folder chosen. These checks become questions for you.");
      else { setTask("scan", "work"); const r = S.mode === "demo" ? DEMO_AUDIT.scan : await API.scan(S.folder); if (r.error) setTask("scan", "skip", r.error); else { S.scan = r; const n = Object.values(r.items).filter(i => i.status === "fail").length; setTask("scan", "done", `${r.files.count} files read (${r.stack.framework}${r.stack.supabase ? " with Supabase" : r.stack.firebase ? " with Firebase" : ""}). ${n} item${n === 1 ? "" : "s"} failed.`); } }
    }
    if (!S.task.review || S.task.review.state !== "done" && S.task.review.state !== "skip") {
      const files = S.scan ? S.scan.review : [];
      if (!files.length) setTask("review", "skip", S.scan ? "Skipped: no server or auth files found." : "Skipped: needs the project folder.");
      else {
        S.ai = S.ai || { findings: [], unverified: [], files: [], done: 0 };
        for (let i = S.ai.done; i < files.length; i++) {
          const f = files[i]; setTask("review", "work", `Reviewing ${f.path} (${i + 1} of ${files.length})`);
          const r = S.mode === "demo" ? (DEMO_AUDIT.review[f.path] || { findings: [] }) : await PMT.ask("ra_code", { stack: `${S.scan.stack.framework}${S.scan.stack.supabase ? " and Supabase" : ""}`, path: f.path, content: f.content });
          (r.findings || []).slice(0, 6).forEach(x => {
            const item = Number(x.item), q = String(x.quote || "").trim();
            const row = { item, status: x.status === "fail" ? "fail" : "warn", issue: String(x.issue || "").trim(), quote: q, fix: String(x.fix || "").trim(), file: f.path };
            if (![2, 4, 6, 7, 14].includes(item) || !row.issue) return;
            (q && inText(q, f.content) ? S.ai.findings : S.ai.unverified).push(row);
          });
          S.ai.files.push(f.path); S.ai.done = i + 1;
        }
        setTask("review", "done", `${files.length} files reviewed. ${S.ai.findings.length} problem${S.ai.findings.length === 1 ? "" : "s"} with a verified quote${S.ai.unverified.length ? `, ${S.ai.unverified.length} not counted (quote not found)` : ""}.`);
      }
    }
    if (!S.task.probe || S.task.probe.state === "work") {
      if (!S.url) setTask("probe", "skip", "Skipped: no address given.");
      else { setTask("probe", "work"); const r = S.mode === "demo" ? DEMO_AUDIT.probe : await API.probe(S.url); if (r.error) setTask("probe", "skip", r.error); else { S.probe = r; const n = Object.values(r.items).filter(i => i.status === "fail").length; setTask("probe", "done", `${r.origin} checked. ${n} item${n === 1 ? "" : "s"} failed.`); } }
    }
    if (!S.task.crawl || S.task.crawl.state === "work") {
      if (!S.url) setTask("crawl", "skip", "Skipped: no address given.");
      else {
        setTask("crawl", "work", "Opening the site...");
        let off = null; if (API.onCrawlProgress) off = API.onCrawlProgress(p => setTask("crawl", "work", `Visiting ${p.page} (${p.done + 1} of up to 15)`));
        const r = S.mode === "demo" ? (await sleep(900), DEMO_AUDIT.crawl) : await API.crawl(S.url); if (off) off();
        if (r.error) setTask("crawl", "skip", r.error); else { S.crawl = r; setTask("crawl", "done", `${r.pages.length} pages visited, ${r.bugs.length} bug${r.bugs.length === 1 ? "" : "s"} found.`); }
      }
    }
    if (!S.task.tests || S.task.tests.state !== "done") {
      setTask("tests", "work");
      const routes = [...new Set([...(S.scan ? S.scan.routes : []), ...(S.crawl && S.crawl.ok ? S.crawl.pages.map(p => p.path) : [])])].slice(0, 25).join(", ");
      const r = S.mode === "demo" ? DEMO_AUDIT.tests : await PMT.ask("ra_tests", { prd: S.prd.slice(0, 5000), routes });
      S.tests = (r.tests || []).filter(t => t && t.title).slice(0, 10).map(t => ({ title: String(t.title), kind: t.kind === "edge" ? "edge" : "main", steps: String(t.steps || ""), expected: String(t.expected || "") }));
      setTask("tests", "done", `${S.tests.length} tests written for you to run.`);
    }
    render();
  } catch (e) { S.err = e.message || "Something went wrong."; S.retry = runAudit; render(); }
}

/* ---------- live run: premortem ---------- */
async function runPanel() {
  S.stage = "run"; S.err = null; render();
  const ctx = [S.context, "AUDIT FINDINGS (from tools and the PM):\n" + auditSummary(combine())].filter(Boolean).join("\n");
  try {
    for (const id of S.panel) {
      if (S.progress[id]?.state === "done") continue;
      S.progress[id] = { state: "work" }; render();
      const p = PANEL.find(x => x.id === id);
      const r = S.mode === "demo" ? { risks: DEMO.raw.filter(([w]) => w === id).map(([, r]) => r) } : await PMT.ask("pm_review", { persona: p, prd: S.prd, context: ctx });
      if (S.mode === "demo") await sleep(500);
      const risks = (r.risks || []).slice(0, 4);
      S.raw = S.raw.filter(x => x.who !== id).concat(risks.map(x => ({ who: id, r: x })));
      S.progress[id] = { state: "done", n: risks.length }; render();
    }
    finish();
  } catch (e) { S.err = e.message || "Something went wrong."; S.retry = runPanel; render(); }
}
async function finish() {
  S.progress._merge = { state: "work" }; render();
  S.risks = build(S.raw);
  const g = S.risks.filter(r => r.gap).length, m = S.raw.length - S.risks.length;
  S.progress._merge = { state: "done", note: `${S.raw.length} risks raised, ${m} duplicate${m === 1 ? "" : "s"} merged, ${g} gap${g === 1 ? "" : "s"}, ${S.risks.filter(r => r.verified).length} quotes verified.` };
  S.progress._chair = { state: "work" }; render();
  try {
    const f = combine();
    const register = S.risks.map(r => `${r.id} (score ${r.score}, L${r.L} x I${r.I}, raised by ${r.by.length}${r.gap ? ", GAP: not in plan" : ""}): ${r.title}. ${r.story}`).join("\n") + "\n\nLAUNCH CHECKLIST RESULTS:\n" + auditSummary(f);
    S.chair = S.mode === "demo" ? DEMO.chair : await PMT.ask("pm_chair", { prd: S.prd, register });
    decide(); S.progress._chair = { state: "done" }; S.stage = "done"; S.tab = "ready"; render(); window.scrollTo(0, 0);
    if (S.mode === "live") PMT.addRecent({ tool: "pre", title: (S.prd.split("\n").find(l => l.trim()) || "Launch check").replace(/^#+\s*/, "").slice(0, 70), verdict: VERDICT[S.final.verdict][0] });
  } catch (e) { S.err = e.message || "Something went wrong."; S.retry = finish; render(); }
}
// Verdict rules are code, not AI: a failed critical item is always no go.
function decide() {
  const f = combine(); let verdict = VERDICT[S.chair?.verdict] ? S.chair.verdict : "go_with_conditions", why = S.chair?.summary || "";
  const SHORT = { 1: "secret keys", 2: "users seeing other users' data", 3: "row level security", 6: "admin pages", 12: "backups", 26: "rollback and on call" };
  const label = n => `${n} (${SHORT[n]})`;
  if (f.criticalFail.length) { verdict = "no_go"; why = `Critical item${f.criticalFail.length > 1 ? "s" : ""} failed: ${f.criticalFail.map(label).join(", ")}. Fix ${f.criticalFail.length > 1 ? "these" : "this"} first; the app does not allow a launch with a critical failure. ${S.chair?.summary || ""}`; }
  else if (verdict === "go" && (f.criticalOpen.length || f.fails.length)) { verdict = "go_with_conditions"; why = `${f.criticalOpen.length ? `Critical item${f.criticalOpen.length > 1 ? "s" : ""} ${f.criticalOpen.join(", ")} still unconfirmed. ` : ""}${f.fails.length ? `${f.fails.length} item${f.fails.length > 1 ? "s" : ""} failed. ` : ""}${S.chair?.summary || ""}`; }
  S.final = { ...f, verdict, why: why.trim() };
}

/* ---------- exports ---------- */
function blocks() {
  const F = S.final, ch = S.chair || {}, v = VERDICT[F.verdict], today = new Date().toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
  const title = (S.prd.split("\n").find(l => l.trim()) || "Launch plan").replace(/^#+\s*/, "").slice(0, 90);
  return [{ t: "title", text: `Launch readiness: ${title}` }, { t: "sub", text: `Verdict: ${v[0]}. Readiness ${F.score}%. ${F.why}` }, { t: "meta", text: `Launch Readiness, PM Toolkit · ${today} · ${S.scan ? S.scan.stack.framework + " project scanned" : "No code scanned"}${S.probe ? " · " + S.probe.origin : ""} · This is a readiness check, not a security audit.` },
    { t: "h", text: "Fix list" }, { t: "table", head: ["ID", "Fix", "Owner", "Priority"], widths: [700, 5800, 1300, 1200], rows: fixList().map(x => [x.id, x.text, x.owner, x.prio]) },
    { t: "h", text: "Readiness checklist" }, { t: "table", head: ["#", "Item", "Result", "Evidence"], widths: [500, 3300, 1300, 3900], rows: Object.values(F.items).map(i => [String(i.n), i.t, ST[i.status][0], [...i.sources.map(s => `${s.source}: ${s.note}`), ...i.sources.flatMap(s => s.evidence.slice(0, 2).map(e => `${e.file}${e.line ? ":" + e.line : ""} ${e.text}`)), i.pm.a ? `PM: ${i.pm.a === "done" ? "done" : i.pm.a === "no" ? "not yet" : "not needed"}${i.pm.ev ? ", " + i.pm.ev : ""}` : ""].filter(Boolean).join(" · ").slice(0, 600)]) },
    { t: "h", text: "Bugs" }, { t: "table", head: ["Severity", "Type", "Where", "What happened"], widths: [1000, 1500, 1800, 4700], rows: bugList().map(b => [b.severity, b.type, b.page, b.detail]) },
    { t: "h", text: "Premortem risks" }, { t: "table", head: ["ID", "Risk", "Score", "Mitigation and owner"], widths: [700, 4100, 900, 3300], rows: S.risks.map(r => [r.id, `${r.title}. ${r.story}${r.gap ? " (Gap: not in the plan)" : ""} Raised by ${r.by.map(nameOf).join(", ")}.`, `${r.score} (L${r.L} I${r.I})`, `${r.mitigation} (${r.owner})`]) },
    { t: "h", text: "Watch list" }, { t: "table", head: ["Signal", "Threshold", "If crossed"], widths: [3600, 2200, 3200], rows: watchList().map(w => [w.signal, w.threshold || "Agree with the team", w.action]) }];
}
async function exportFile(kind) { S.toast = "Creating the file..."; render(); const r = await PMT.exportFile(kind, blocks(), "Launch readiness"); S.toast = r?.canceled ? "" : r?.error || (r?.file ? `Saved ${r.file.split(/[\\/]/).pop()}` : ""); render(); }
function csv() { const q = v => '"' + String(v ?? "").replace(/"/g, '""') + '"'; return ["Summary,Description,Priority,Labels", ...fixList().map(x => [q(x.text.slice(0, 120)), q(`${x.text} Owner: ${x.owner}`), q(x.prio), q("launch-readiness " + x.id)].join(","))].join("\n"); }
function saveCsv() { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv()], { type: "text/csv" })); a.download = "launch_fix_list.csv"; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); S.toast = "Saved launch_fix_list.csv"; render(); }

/* ---------- recorded example ---------- */
const LIVE = window.LiveRules;
const SAMPLE = `# Idle compressor alerts for cement plants

Tell the shift supervisor on WhatsApp within 20 minutes when compressors run while the line is stopped, and show the cost in rupees.

## Problem
Compressors keep running at high load during production stops, mostly on night shifts. The plant learns about it only when the monthly bill arrives.

## Goals
Compressor energy cost 10% lower within 3 months of pilot start (today about 4 lakh rupees a month).

## Requirements
R1 Detect compressor load above 60% while the production line is stopped for more than 20 minutes.
R2 Send the alert to the shift supervisor on WhatsApp, with no new app to install.
R3 Show wasted energy as cost in rupees as well as kWh.
R4 Send the plant head a daily summary of idle running, cost and alerts handled.

## Not in scope
Automatic compressor shutdown. Rollout to other customers before the pilot ends.`;
const DEMO = {
  raw: [
    ["customer", { title: "Supervisors mute the alerts", story: "Night supervisors get several alerts during planned maintenance and start ignoring the WhatsApp group. Within a month nobody acts on alerts.", likelihood: 4, impact: 4, early_signal: "Share of alerts acted on within 30 minutes falls below 50%", mitigation: "Let supervisors mark planned running and suppress repeats for 2 hours", owner: "Product", quote: "Send the alert to the shift supervisor on WhatsApp" }],
    ["customer", { title: "Rupee figure not trusted", story: "The cost shown uses a flat tariff, while the plant pays time of day rates, so the plant head sees numbers that do not match the bill and loses trust.", likelihood: 3, impact: 3, early_signal: "Plant head questions the cost figures in the first review", mitigation: "Use the plant's actual tariff slabs and show the assumption", owner: "Product", quote: "Show wasted energy as cost in rupees" }],
    ["support", { title: "Alert fatigue from planned maintenance", story: "Planned maintenance stops trigger alerts every night, supervisors complain and ask support to switch alerts off.", likelihood: 4, impact: 3, early_signal: "More than 3 complaints a week about false alerts", mitigation: "Add a planned maintenance calendar that pauses alerts", owner: "Support", quote: "" }],
    ["eng", { title: "Line stop signal unreliable", story: "The production stop status from line data arrives late or is missing at one plant, so idle running is never detected or is detected wrongly.", likelihood: 3, impact: 5, early_signal: "Gaps in line status data longer than 10 minutes", mitigation: "Validate line signal quality at each pilot plant in week 1", owner: "Engineering", quote: "while the production line is stopped for more than 20 minutes" }],
    ["eng", { title: "WhatsApp template approval delays", story: "Business message templates are not approved before the pilot date, so alerts cannot be sent at launch.", likelihood: 3, impact: 4, early_signal: "Templates not approved two weeks before launch", mitigation: "Submit templates now and prepare SMS as a fallback", owner: "Engineering", quote: "" }],
    ["security", { title: "Supervisor phone numbers shared without consent", story: "Supervisor phone numbers are collected from the plant HR sheet and used for alerts without clear consent.", likelihood: 2, impact: 4, early_signal: "Any supervisor asks why they are receiving messages", mitigation: "Collect opt in consent during onboarding and allow opting out", owner: "Legal", quote: "" }],
    ["legal", { title: "Savings claim in the pitch", story: "Sales promises 10% savings to the customer as a guarantee, but the pilot goal is only a target, creating a dispute when savings are lower.", likelihood: 2, impact: 4, early_signal: "Contract or emails mention guaranteed savings", mitigation: "Word savings as a pilot target, not a guarantee", owner: "Sales", quote: "Compressor energy cost 10% lower within 3 months" }],
    ["finance", { title: "Savings too small to justify rollout", story: "Idle running turns out to be a small share of compressor cost at the pilot plant, so the 10% target is missed and rollout is not funded.", likelihood: 3, impact: 4, early_signal: "Idle hours in the first two weeks below 5% of running hours", mitigation: "Measure a two week baseline of idle hours before promising the target", owner: "Product", quote: "today about 4 lakh rupees a month" }],
    ["support", { title: "Supervisors ignore repeated alerts", story: "The same compressor alerts again and again during long stops, and supervisors stop reading the messages.", likelihood: 4, impact: 3, early_signal: "Read rate of alerts drops week on week", mitigation: "Suppress repeat alerts for the same compressor for 2 hours", owner: "Product", quote: "Send the alert to the shift supervisor on WhatsApp" }]
  ],
  chair: { verdict: "go_with_conditions", summary: "The core idea is sound and narrowly scoped, but two risks could quietly kill the pilot: alerts being ignored and an unreliable line stop signal.", blockers: ["R1", "R2"], conditions: ["Add planned running and repeat suppression before the pilot starts", "Validate the line stop signal at the pilot plant in week 1", "Get WhatsApp templates approved, with SMS as a fallback"], vague: [], watch: [{ signal: "Alerts acted on within 30 minutes", threshold: "Below 50% in any week", action: "Review alert rules with supervisors" }, { signal: "Line status data gaps", threshold: "Longer than 10 minutes", action: "Pause alerts for that line and fix the feed" }, { signal: "Idle hours as share of running hours", threshold: "Below 5% after two weeks", action: "Revisit the savings target with the plant head" }] }
};
const DEMO_AUDIT = {"scan":{"ok":true,"folder":"idlewatch","stack":{"framework":"Next.js","supabase":true,"firebase":false,"ai":["openai"],"payments":false},"files":{"count":184,"code":61,"skipped":0},"items":{"1":{"status":"fail","note":"5 exposed secrets. Remove them and rotate every key that was exposed.","evidence":[{"file":".env.local","line":2,"text":"Supabase service role key: eyJhbGci… (in a .env file that was committed to git)","why":"in a .env file that was committed to git"},{"file":".env.local","line":3,"text":"NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY=… (a secret with a public prefix is sent to every browser)","why":"a secret with a public prefix is sent to every browser"},{"file":".env.local","line":1,"text":"The whole file (git does not ignore this .env file, so it can be pushed to GitHub)","why":"git does not ignore this .env file, so it can be pushed to GitHub"},{"file":"components/Alerts.tsx","line":3,"text":"const key = process.env.SUPABASE_SERVICE_ROLE_KEY; (a server secret is used in code that runs in the browser)","why":"a server secret is used in code that runs in the browser"},{"file":"lib/supabaseAdmin.ts","line":2,"text":"Supabase service role key: eyJhbGci… (written in the code)","why":"written in the code"}],"source":"Code scan"},"3":{"status":"fail","note":"1 of 2 tables have no row level security: alerts. Anyone with the public key can read them.","evidence":[{"file":"supabase/migrations/001.sql","line":1,"text":"create table alerts (no \"enable row level security\")"},{"file":"supabase/migrations/001.sql","line":4,"text":"create policy \"all\" on public.plants for select using (true); (policy lets anyone read)"}],"source":"Code scan"},"4":{"status":"warn","note":"1 server files and no validation library (such as zod). Check every input on the server.","evidence":[],"source":"Code scan"},"5":{"status":"fail","note":"9 packages. 1 possibly misspelled. 2 never imported, remove them. No lockfile, so installs are not repeatable. Also run \"npm audit\" before launch.","evidence":[{"file":"package.json","line":0,"text":"\"axois\" looks like a misspelling of \"axios\". Misspelled packages are a common way to ship malware."},{"file":"package.json","line":0,"text":"\"axois\" is installed but never imported"},{"file":"package.json","line":0,"text":"\"lodash\" is installed but never imported"},{"file":"package.json","line":0,"text":"\"moment\": \"latest\" can change without warning"}],"source":"Code scan"},"6":{"status":"warn","note":"1 admin file found and no middleware.ts that protects routes. Check each admin page checks the user's role on the server.","evidence":[{"file":"app/admin/page.tsx","line":1,"text":"admin page or action"}],"source":"Code scan"},"10":{"status":"warn","note":"1 places with placeholder or fake data.","evidence":[{"file":"components/Alerts.tsx","line":4,"text":"export default function Alerts(){ console.log(\"debug\"); return <div>Lorem ipsum alerts <a href=\"http://localhost:3000/help\">Help</a></div> }"}],"source":"Code scan"},"11":{"status":"fail","note":"1 links point to localhost and will break in production.","evidence":[{"file":"components/Alerts.tsx","line":4,"text":"export default function Alerts(){ console.log(\"debug\"); return <div>Lorem ipsum alerts <a href=\"http://localhost:3000/help\">Help</a></div> }"}],"source":"Code scan"},"13":{"status":"fail","note":"No error logging service found (such as Sentry). No error page or error boundary found, users may see a blank screen.","evidence":[],"source":"Code scan"},"14":{"status":"fail","note":"Paid AI API in use (openai) with no rate limiting. One user or bot can run up the bill. Add a limit per user and a spend cap.","evidence":[],"source":"Code scan"},"16":{"status":"fail","note":"1 hard coded test account or password.","evidence":[{"file":"app/login.ts","line":1,"text":"export const demo = { email: \"test@example.com\", password: \"test1234\" };"}],"source":"Code scan"},"23":{"status":"unclear","note":"The project is in git. Confirm a second person or a fresh AI session reviewed the code.","evidence":[],"source":"Code scan"},"24":{"status":"fail","note":"The README is still the default template. Replace it with deployment steps, where secrets live and owners.","evidence":[{"file":"README.md","line":1,"text":"This is a [Next.js](https://nextjs.org/) project bootstrapped with [`create-next-app`]."}],"source":"Code scan"}},"review":[{"path":"app/api/alerts/route.ts","content":"import OpenAI from \"openai\";\nimport { admin } from \"../../../lib/supabaseAdmin\";\nexport async function POST(req: Request) {\n  const body = await req.json();\n  const { data } = await admin.from(\"alerts\").insert({ plant: body.plant, user_id: body.user_id });\n  return Response.json(data);\n}\n","cut":false},{"path":"app/admin/page.tsx","content":"export default function Admin(){ return <div>Admin</div> }\n","cut":false},{"path":"app/login.ts","content":"export const demo = { email: \"test@example.com\", password: \"test1234\" };\n","cut":false},{"path":"lib/supabaseAdmin.ts","content":"import { createClient } from \"@supabase/supabase-js\";\nexport const admin = createClient(\"https://x.supabase.co\", \"eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIiwiaXNzIjoic3VwYWJhc2UifQ.abcdefghijklmnopqrstuv\");\n","cut":false},{"path":"components/Alerts.tsx","content":"\"use client\";\nimport moment from \"moment\";\nconst key = process.env.SUPABASE_SERVICE_ROLE_KEY;\nexport default function Alerts(){ console.log(\"debug\"); return <div>Lorem ipsum alerts <a href=\"http://localhost:3000/help\">Help</a></div> }\n","cut":false}],"reviewSkipped":[],"routes":["/","/admin","/dashboard"],"ms":8},"probe":{"ok":true,"origin":"https://idlewatch-pilot.vercel.app","scripts":7,"items":{"1":{"status":"fail","source":"Live check","note":"1 secret key found in the published JavaScript. Rotate these keys now.","evidence":[{"file":"/_next/static/chunks/app/layout-8f2c1a.js","line":0,"text":"Supabase service role key: eyJhbGci… (anyone can read this in the browser)"}]},"13":{"status":"pass","source":"Live check","note":"Unknown pages return a proper 404 page.","evidence":[]},"15":{"status":"pass","source":"Live check","note":"HTTPS is on and http redirects to it. Missing security headers: Content-Security-Policy, protection against framing (X-Frame-Options).","evidence":[{"file":"https://idlewatch-pilot.vercel.app","line":0,"text":"Missing header: Content-Security-Policy"}]}}},"crawl":{"ok":true,"pages":[{"path":"/","status":200,"ms":1400,"lang":true,"viewport":true,"legal":{"privacy":true,"terms":false}},{"path":"/dashboard","status":200,"ms":2300,"lang":true,"viewport":true,"legal":{}},{"path":"/alerts","status":200,"ms":1900,"lang":true,"viewport":true,"legal":{}},{"path":"/reports","status":200,"ms":7400,"lang":true,"viewport":true,"legal":{}},{"path":"/settings","status":200,"ms":1600,"lang":true,"viewport":true,"legal":{}},{"path":"/help","status":404,"ms":500,"lang":true,"viewport":true,"legal":{}},{"path":"/privacy","status":200,"ms":900,"lang":true,"viewport":true,"legal":{"privacy":true}}],"mobile":[{"path":"/","overflow":0},{"path":"/dashboard","overflow":212},{"path":"/alerts","overflow":0},{"path":"/reports","overflow":0}],"bugs":[{"type":"Page error","page":"/reports","detail":"TypeError: Cannot read properties of undefined (reading 'map') at ReportTable","severity":"high"},{"type":"Failed request","page":"/reports","detail":"500 GET https://idlewatch-pilot.vercel.app/api/reports?range=30d","severity":"high"},{"type":"Broken link","page":"/help","detail":"Page returns 404","severity":"high"},{"type":"Slow page","page":"/reports","detail":"Took 7.4 seconds to load","severity":"medium"},{"type":"Accessibility","page":"/settings","detail":"3 form fields with no label: threshold, phone, plant","severity":"medium"},{"type":"Accessibility","page":"/dashboard","detail":"4 buttons or links with no readable name","severity":"low"},{"type":"Fake data","page":"/alerts","detail":"2 placeholder words on the page (such as lorem ipsum)","severity":"medium"},{"type":"Phone layout","page":"/dashboard","detail":"Content is 212px wider than a phone screen, so it scrolls sideways","severity":"medium"}]},"review":{"app/api/alerts/route.ts":{"findings":[{"item":2,"status":"fail","issue":"The user id comes from the request body and the insert uses the service role client, which skips row level security, so anyone can create alerts for any user.","quote":"const { data } = await admin.from(\"alerts\").insert({ plant: body.plant, user_id: body.user_id });","fix":"Get the user from the session on the server and use a client with the user's token, not the service role."},{"item":4,"status":"warn","issue":"The request body is used without any validation.","quote":"const body = await req.json();","fix":"Validate the body with zod before using it."},{"item":7,"status":"fail","issue":"The route never checks that the caller is logged in.","quote":"export async function POST(req: Request) {","fix":"Read the session at the start and return 401 when there is none."}]},"app/admin/page.tsx":{"findings":[{"item":6,"status":"fail","issue":"The admin page renders for anyone who opens /admin.","quote":"export default function Admin(){ return <div>Admin</div> }","fix":"Check the user's role on the server and redirect anyone who is not an admin."}]},"components/Alerts.tsx":{"findings":[{"item":2,"status":"warn","issue":"Alerts are fetched for all plants.","quote":"const all = await supabase.from(\"alerts\").select(\"*\")","fix":"Filter by the user's plant."}]}},"tests":{"tests":[{"title":"Supervisor gets a WhatsApp alert","kind":"main","steps":"1. Open /settings and add your phone number.\n2. Ask engineering to simulate a compressor at 70% load with the line stopped for 25 minutes.\n3. Watch your phone.","expected":"A WhatsApp message arrives within 20 minutes with the compressor name and the cost in rupees."},{"title":"Cost shown in rupees","kind":"main","steps":"1. Open /alerts.\n2. Open the newest alert.","expected":"The alert shows wasted kWh and the cost in rupees."},{"title":"Daily summary for the plant head","kind":"main","steps":"1. Log in as the plant head.\n2. Open /reports or wait for the 8 am summary.","expected":"The summary lists idle hours, cost and alerts handled for yesterday."},{"title":"Reports load for 30 days","kind":"main","steps":"1. Open /reports.\n2. Choose the last 30 days.","expected":"A table and chart for 30 days appear within 3 seconds."},{"title":"No alerts yet","kind":"edge","steps":"1. Log in with a new plant that has no data.\n2. Open /alerts.","expected":"A friendly message explains that alerts will appear here, not a blank page."},{"title":"Bad phone number","kind":"edge","steps":"1. Open /settings.\n2. Enter abc123 as the phone number and save.","expected":"A clear error asks for a valid number, and nothing is saved."},{"title":"Double click on Save","kind":"edge","steps":"1. Open /settings.\n2. Change the threshold.\n3. Double click Save quickly.","expected":"The setting is saved once."},{"title":"Another user's plant","kind":"edge","steps":"1. Log in as plant A.\n2. Change the plant id in the address to plant B.","expected":"Access is refused."}]},"testRes":{"0":"pass","1":"pass","2":"pass","3":"fail","4":"pass","5":"pass","6":"fail","7":"fail"},"pm":{"12":{"a":"done","ev":"Supabase daily backups on the Pro plan, restore tested on 28 Nov"},"15":{"a":"done","ev":"Vercel preview deployments for staging, instant rollback in Vercel"},"17":{"a":"no"},"18":{"a":"no"},"19":{"a":"done","ev":"Chrome on Android, Safari on iPhone 13, Chrome on Windows"},"20":{"a":"no"},"21":{"a":"done","ev":"Privacy page live, no tracking cookies"},"22":{"a":"done","ev":"Only Harshit and Arjun have Supabase access"},"23":{"a":"done","ev":"Reviewed by Arjun on 1 Dec"},"25":{"a":"done","ev":"Night supervisors at Plant 2, feedback in a WhatsApp group"},"26":{"a":"done","ev":"Roll back if more than 5 false alerts a night; Harshit on call in week one"}}};

async function runDemo() {
  reset("demo"); S.prd = SAMPLE; S.context = "Pilot at one cement plant"; S.folder = "C:\\Projects\\idlewatch"; S.url = "https://idlewatch-pilot.vercel.app"; S.own = true; render(); await sleep(1200); if (S.mode !== "demo") return;
  await runAudit(); if (S.mode !== "demo") return; await sleep(1200);
  S.stage = "checks"; S.testRes = DEMO_AUDIT.testRes; S.pm = DEMO_AUDIT.pm; render(); await sleep(1600); if (S.mode !== "demo") return;
  S.stage = "panel"; render(); await sleep(900); if (S.mode !== "demo") return;
  await runPanel();
}

/* ---------- events ---------- */
$("app").addEventListener("input", e => {
  const f = e.target.dataset.f; if (f) S[f] = e.target.value;
  const n = e.target.dataset.ev; if (n) { S.pm[n] = { ...(S.pm[n] || {}), ev: e.target.value }; }
});
$("app").addEventListener("change", e => {
  if (e.target.dataset.act === "tick") S.checked[e.target.dataset.id] = e.target.checked;
  if (e.target.dataset.act === "own") S.own = e.target.checked;
});
$("app").addEventListener("click", async e => {
  const b = e.target.closest("[data-act]"); if (!b || b.disabled || b.dataset.act === "tick" || b.dataset.act === "own") return;
  ({
    sample: () => { S.prd = SAMPLE; S.context = "Pilot at one cement plant"; render(); },
    useSpec: () => { const l = store.get("pmt_last_prd", null); if (l) { S.prd = l.md; render(); } },
    pickFolder: async () => { if (!API.pickFolder) { S.formErr = "Choosing a folder works in the desktop app."; render(); return; } const f = await API.pickFolder(); if (f) { S.folder = f; render(); } },
    clearFolder: () => { S.folder = ""; render(); },
    startAudit: () => {
      S.formErr = "";
      if (S.prd.trim().length < 80) S.formErr = "Paste a plan of at least a few sentences first.";
      else if (S.url.trim() && !S.own) S.formErr = "Tick the box to confirm you own the site or have permission to test it, or remove the address.";
      if (S.formErr) { render(); return; }
      S.task = {}; S.scan = S.probe = S.crawl = S.ai = null; S.tests = []; S.testRes = {}; runAudit();
    },
    toChecks: () => { S.stage = "checks"; render(); window.scrollTo(0, 0); },
    backAudit: () => { S.stage = "audit"; render(); },
    chip: () => { const { kind, id, v } = b.dataset; if (kind === "test") S.testRes[id] = v; else S.pm[id] = { ...(S.pm[id] || {}), a: v }; render(); },
    toPanel: () => { S.stage = "panel"; render(); window.scrollTo(0, 0); },
    backChecks: () => { S.stage = "checks"; render(); },
    toggle: () => { const id = b.dataset.id; S.panel = S.panel.includes(id) ? S.panel.filter(x => x !== id) : PANEL.filter(p => S.panel.includes(p.id) || p.id === id).map(p => p.id); render(); },
    start: () => { S.progress = {}; S.raw = []; runPanel(); },
    reverdict: () => { decide(); S.stage = "done"; S.toast = ""; render(); window.scrollTo(0, 0); },
    editChecks: () => { S.stage = "checks"; S.toast = ""; render(); window.scrollTo(0, 0); },
    retry: () => { if (S.retry) { const r = S.retry; S.retry = null; S.err = null; r(); } },
    restart: () => { reset("live"); render(); },
    demo: runDemo, exitDemo: () => { reset("live"); render(); },
    tab: () => { S.tab = b.dataset.k; render(); },
    dlPdf: () => exportFile("pdf"), dlDocx: () => exportFile("docx"), dlCsv: saveCsv,
    checkModel: () => PMT.check()
  }[b.dataset.act] || (() => {}))();
});
reset("live");
PMT.onModel(() => { if (S.stage === "product") render(); });
render(); PMT.check();
}
