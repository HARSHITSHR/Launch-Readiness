// Launch Readiness: code scan of a project folder. Plain Node, no AI, no network.
// Tuned for the common vibecoded stack: Next.js or React with Vite, Supabase, Vercel.
const fs = require("fs");
const path = require("path");

const SKIP_DIRS = new Set(["node_modules", ".git", ".next", "dist", "build", "out", ".vercel", "coverage", ".turbo", ".cache", ".svelte-kit", ".expo", "vendor", "__pycache__", ".idea", ".vscode"]);
const TEXT_EXT = new Set([".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".json", ".sql", ".md", ".html", ".vue", ".svelte", ".yml", ".yaml", ".toml", ".rules", ".txt", ".py"]);
const MAX_FILES = 4000, MAX_SIZE = 400 * 1024;
const CODE_RE = /\.(jsx?|tsx?|mjs|cjs|vue|svelte|py)$/;
const isTest = p => /(^|\/)(__tests__|tests?|e2e|cypress|playwright|fixtures?|mocks?|stories)(\/|$)|\.(test|spec|stories)\.\w+$/i.test(p);
const isEnv = p => /(^|\/)\.env(\.[\w.-]+)?$/.test(p);
const isExample = p => /\.(example|sample|template)$|\.env\.(example|sample|template)/.test(p);

/* ---------- secret patterns, shared with the live check ---------- */
const SECRET_RULES = [
  { name: "AWS access key", re: /AKIA[0-9A-Z]{16}/g },
  { name: "Stripe live secret key", re: /\b[sr]k_live_[0-9a-zA-Z]{20,}/g },
  { name: "Anthropic API key", re: /sk-ant-[A-Za-z0-9_-]{20,}/g },
  { name: "OpenAI API key", re: /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}/g },
  { name: "GitHub token", re: /\bgh[pousr]_[A-Za-z0-9]{36,}/g },
  { name: "Slack token", re: /\bxox[baprs]-[A-Za-z0-9-]{10,}/g },
  { name: "Private key", re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g },
  { name: "Resend or SendGrid key", re: /\b(?:re_[A-Za-z0-9]{20,}|SG\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,})/g }
];
const JWT_RE = /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g;
function jwtRole(tok) {
  try { const p = JSON.parse(Buffer.from(tok.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8")); return p.role || ""; } catch (e) { return ""; }
}
const mask = s => s.length > 10 ? s.slice(0, 8) + "…" : "…";
// Finds secrets in a block of text. Supabase anon keys are public by design and are ignored.
function findSecrets(text) {
  const out = [];
  SECRET_RULES.forEach(r => { for (const m of text.matchAll(r.re)) out.push({ kind: r.name, value: mask(m[0]), index: m.index }); });
  for (const m of text.matchAll(JWT_RE)) if (jwtRole(m[0]) === "service_role") out.push({ kind: "Supabase service role key", value: mask(m[0]), index: m.index });
  return out;
}
const lineAt = (text, i) => text.slice(0, i).split("\n").length;
const lineText = (text, n) => (text.split("\n")[n - 1] || "").trim().slice(0, 160);

/* ---------- small helpers ---------- */
function walk(root) {
  const files = []; let skipped = 0;
  const go = dir => {
    let list; try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const d of list) {
      const full = path.join(dir, d.name), rel = path.relative(root, full).split(path.sep).join("/");
      if (d.isDirectory()) { if (!SKIP_DIRS.has(d.name)) go(full); continue; }
      if (!d.isFile()) continue;
      const ext = path.extname(d.name).toLowerCase();
      if (!TEXT_EXT.has(ext) && !isEnv(rel) && d.name !== ".gitignore" && d.name !== "README") continue;
      if (files.length >= MAX_FILES) { skipped++; continue; }
      let size = 0; try { size = fs.statSync(full).size; } catch (e) { continue; }
      if (size > MAX_SIZE) { skipped++; continue; }
      try { files.push({ path: rel, text: fs.readFileSync(full, "utf8") }); } catch (e) { skipped++; }
    }
  };
  go(root);
  return { files, skipped };
}
function lev(a, b) {
  const m = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) m[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) { m[i][j] = Math.min(m[i - 1][j] + 1, m[i][j - 1] + 1, m[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) m[i][j] = Math.min(m[i][j], m[i - 2][j - 2] + 1); }
  return m[a.length][b.length];
}
const POPULAR = ["react", "react-dom", "next", "vue", "axios", "lodash", "express", "zod", "@supabase/supabase-js", "@supabase/ssr", "stripe", "openai", "tailwindcss", "typescript", "dotenv", "moment", "dayjs", "uuid", "jsonwebtoken", "bcrypt", "bcryptjs", "cors", "mongoose", "prisma", "@prisma/client", "firebase", "framer-motion", "clsx", "date-fns", "nodemailer", "lucide-react", "react-router-dom", "react-hook-form", "recharts", "sonner", "resend", "vite", "eslint", "postcss", "autoprefixer"];
const IMPLICIT = /^(react|react-dom|next|vite|typescript|tailwindcss|postcss|autoprefixer|eslint.*|prettier.*|sharp|@types\/.*|@vercel\/.*|tailwindcss-animate|@tailwindcss\/.*|server-only|client-only|@next\/.*|@vitejs\/.*|tslib)$/;
function gitignoreRules(text) {
  return String(text || "").split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith("#") && !l.startsWith("!")).map(l => {
    const pat = l.replace(/^\//, "").replace(/\/$/, "");
    const re = new RegExp("^" + pat.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*/g, "§").replace(/\*/g, "[^/]*").replace(/§/g, ".*").replace(/\?/g, ".") + "$");
    return p => re.test(p) || re.test(p.split("/").pop());
  });
}

/* ---------- the scan ---------- */
function scan(root) {
  const t0 = Date.now();
  if (!root || !fs.existsSync(root) || !fs.statSync(root).isDirectory()) return { error: "That folder could not be opened." };
  const { files, skipped } = walk(root);
  const byPath = Object.fromEntries(files.map(f => [f.path, f.text]));
  let pkg = {}; try { pkg = JSON.parse(byPath["package.json"] || "{}"); } catch (e) { pkg = {}; }
  const deps = { ...(pkg.dependencies || {}) }, dev = { ...(pkg.devDependencies || {}) }, all = { ...deps, ...dev };
  const has = n => n in all;
  const stack = {
    framework: has("next") ? "Next.js" : has("vite") ? "React with Vite" : has("react") ? "React" : has("vue") ? "Vue" : has("svelte") || has("@sveltejs/kit") ? "Svelte" : pkg.name ? "Node" : "Unknown",
    supabase: has("@supabase/supabase-js") || has("@supabase/ssr") || files.some(f => f.path.startsWith("supabase/")),
    firebase: has("firebase") || has("firebase-admin"),
    ai: Object.keys(all).filter(n => /^(openai|@anthropic-ai\/sdk|@google\/generative-ai|@google\/genai|ai|@ai-sdk\/.+|replicate|groq-sdk|@mistralai\/.+)$/.test(n)),
    payments: has("stripe") || has("razorpay")
  };
  const code = files.filter(f => CODE_RE.test(f.path) && !isTest(f.path));
  const items = {};
  const set = (n, status, note, evidence = []) => { items[n] = { status, note, evidence: evidence.slice(0, 8), source: "Code scan" }; };
  const ev = (f, i, extra) => { const ln = lineAt(f.text, i); return { file: f.path, line: ln, text: extra || lineText(f.text, ln) }; };

  /* 1 secrets */
  const ignore = gitignoreRules(byPath[".gitignore"]);
  const ignored = p => ignore.some(fn => fn(p));
  let gitIndex = null; try { gitIndex = fs.readFileSync(path.join(root, ".git", "index")); } catch (e) { gitIndex = null; }
  const committed = p => !!gitIndex && gitIndex.includes(Buffer.from(p + "\0"));
  const sec = { fail: [], warn: [] };
  files.forEach(f => {
    const env = isEnv(f.path);
    findSecrets(f.text).forEach(s => {
      const e = ev(f, s.index, `${s.kind}: ${s.value}`);
      if (env && !isExample(f.path) && ignored(f.path) && !committed(f.path)) return; // a secret in a private .env file is where it belongs
      sec.fail.push({ ...e, why: env ? (committed(f.path) ? "in a .env file that was committed to git" : isExample(f.path) ? "a real key in an example file" : "in a .env file that git does not ignore") : "written in the code" });
    });
    if (env) {
      for (const m of f.text.matchAll(/^\s*((?:NEXT_PUBLIC|VITE|REACT_APP|EXPO_PUBLIC)_[A-Z0-9_]*(?:SECRET|SERVICE_ROLE|PRIVATE|PASSWORD)[A-Z0-9_]*)\s*=\s*\S+/gm)) sec.fail.push({ ...ev(f, m.index, m[1] + "=…"), why: "a secret with a public prefix is sent to every browser" });
      if (!isExample(f.path) && /=\s*\S/.test(f.text) && !ignored(f.path)) sec.fail.push({ file: f.path, line: 1, text: "The whole file", why: "git does not ignore this .env file, so it can be pushed to GitHub" });
      else if (!isExample(f.path) && committed(f.path)) sec.fail.push({ file: f.path, line: 1, text: "The whole file", why: "this .env file is in git history; rotate every key in it" });
    } else if (CODE_RE.test(f.path)) {
      for (const m of f.text.matchAll(/(?:secret|password|passwd|api[_-]?key|access[_-]?token)\w*\s*[:=]\s*["'`]([^"'`\s]{16,})["'`]/gi)) if (!/process\.env|import\.meta\.env|your|example|xxx|placeholder|<|\$\{/i.test(m[0])) sec.warn.push({ ...ev(f, m.index), why: "looks like a hard coded secret" });
      const clientish = /^\s*["']use client["']/m.test(f.text) || (stack.framework !== "Next.js" && /^src\//.test(f.path));
      if (clientish) for (const m of f.text.matchAll(/(SUPABASE_SERVICE_ROLE\w*|SERVICE_ROLE_KEY|STRIPE_SECRET\w*|OPENAI_API_KEY)/g)) sec.fail.push({ ...ev(f, m.index), why: "a server secret is used in code that runs in the browser" });
    }
  });
  set(1, sec.fail.length ? "fail" : sec.warn.length ? "warn" : "pass",
    sec.fail.length ? `${sec.fail.length} exposed secret${sec.fail.length > 1 ? "s" : ""}. Remove them and rotate every key that was exposed.` : sec.warn.length ? "Possible hard coded secrets. Check each one." : "No secret keys found in the code. Keep keys in .env files that git ignores.",
    [...sec.fail, ...sec.warn].map(x => ({ ...x, text: `${x.text} (${x.why})` })));

  /* 3 row level security */
  const sqlFiles = files.filter(f => f.path.endsWith(".sql"));
  if (stack.supabase) {
    if (!sqlFiles.length) set(3, "unclear", "Supabase is used but there are no SQL migrations in the folder. Check row level security on every table in the Supabase dashboard.");
    else {
      const tables = {}, rls = new Set(), openPol = [];
      sqlFiles.forEach(f => {
        for (const m of f.text.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?(?:"?public"?\.)?"?(\w+)"?/gi)) tables[m[1].toLowerCase()] = ev(f, m.index);
        for (const m of f.text.matchAll(/alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?(?:"?public"?\.)?"?(\w+)"?\s+enable\s+row\s+level\s+security/gi)) rls.add(m[1].toLowerCase());
        for (const m of f.text.matchAll(/create\s+policy[\s\S]{0,300}?using\s*\(\s*true\s*\)/gi)) openPol.push({ ...ev(f, m.index), text: lineText(f.text, lineAt(f.text, m.index)) + " (policy lets anyone read)" });
      });
      const missing = Object.keys(tables).filter(t => !rls.has(t));
      if (missing.length) set(3, "fail", `${missing.length} of ${Object.keys(tables).length} tables have no row level security: ${missing.join(", ")}. Anyone with the public key can read them.`, [...missing.map(t => ({ ...tables[t], text: `create table ${t} (no "enable row level security")` })), ...openPol]);
      else if (openPol.length) set(3, "warn", "Row level security is on, but some policies allow everyone.", openPol);
      else set(3, "pass", `Row level security is on for all ${Object.keys(tables).length} tables in the migrations.`);
    }
  } else if (stack.firebase) {
    const rules = files.find(f => /firestore\.rules$|database\.rules\.json$/.test(f.path));
    if (!rules) set(3, "unclear", "Firebase is used but no security rules file was found. Check rules in the Firebase console.");
    else if (/allow\s+read\s*,\s*write\s*:\s*if\s+true|"\.read"\s*:\s*true/.test(rules.text)) set(3, "fail", "Firebase rules allow anyone to read and write.", [ev(rules, rules.text.search(/allow\s+read|\.read/))]);
    else set(3, "pass", "Firebase security rules are present and not fully open.");
  } else set(3, "unclear", "No Supabase or Firebase found. Confirm that every database table limits who can read it.");

  /* 5 dependencies */
  const lock = ["package-lock.json", "pnpm-lock.yaml", "yarn.lock", "bun.lockb", "bun.lock"].some(l => fs.existsSync(path.join(root, l)));
  const blob = code.map(f => f.text).join("\n") + "\n" + Object.entries(byPath).filter(([p]) => /config\.(js|mjs|cjs|ts)$/.test(p)).map(([, t]) => t).join("\n");
  const unused = Object.keys(deps).filter(n => !IMPLICIT.test(n) && !new RegExp(`["'\`]${n.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}(/[^"'\`]*)?["'\`]`).test(blob));
  const typos = Object.keys(all).map(n => ({ n, near: POPULAR.find(p => p !== n && !(p in all) && Math.abs(p.length - n.length) <= 1 && lev(p, n) === 1) })).filter(x => x.near);
  const loose = Object.entries(all).filter(([, v]) => v === "*" || v === "latest");
  const depEv = [...typos.map(t => ({ file: "package.json", line: 0, text: `"${t.n}" looks like a misspelling of "${t.near}". Misspelled packages are a common way to ship malware.` })), ...unused.map(n => ({ file: "package.json", line: 0, text: `"${n}" is installed but never imported` })), ...loose.map(([n, v]) => ({ file: "package.json", line: 0, text: `"${n}": "${v}" can change without warning` }))];
  if (!pkg.name && !Object.keys(all).length) set(5, "unclear", "No package.json found. Confirm dependencies were reviewed.");
  else set(5, typos.length ? "fail" : unused.length || loose.length || !lock ? "warn" : "pass",
    `${Object.keys(all).length} packages. ${typos.length ? `${typos.length} possibly misspelled. ` : ""}${unused.length ? `${unused.length} never imported, remove them. ` : ""}${lock ? "" : "No lockfile, so installs are not repeatable. "}Also run "npm audit" before launch.`, depEv);

  /* 6 admin pages, 4 validation: code hints, the AI review decides */
  const adminFiles = code.filter(f => /(^|\/)(admin|staff|internal|backoffice)(\/|\.|$)/i.test(f.path));
  const middleware = files.find(f => /^(src\/)?middleware\.(ts|js)$/.test(f.path));
  if (!adminFiles.length) set(6, "pass", "No admin pages found in the code.");
  else set(6, middleware ? "unclear" : "warn", `${adminFiles.length} admin file${adminFiles.length > 1 ? "s" : ""} found${middleware ? "; the AI review checks that they are protected." : " and no middleware.ts that protects routes. Check each admin page checks the user's role on the server."}`, adminFiles.slice(0, 5).map(f => ({ file: f.path, line: 1, text: "admin page or action" })));
  const validator = ["zod", "yup", "valibot", "joi", "superstruct", "@sinclair/typebox", "ajv"].find(has);
  const apiFiles = code.filter(f => /(^|\/)app\/.*\/route\.(ts|js)$|(^|\/)pages\/api\/|(^|\/)supabase\/functions\/|^\s*["']use server["']/m.test(f.path) || /^\s*["']use server["']/m.test(f.text));
  if (apiFiles.length) set(4, validator ? "unclear" : "warn", validator ? `${validator} is installed; the AI review checks that server code uses it.` : `${apiFiles.length} server files and no validation library (such as zod). Check every input on the server.`);
  else set(4, "unclear", "No server routes found in the folder. Confirm inputs are checked on the server (Supabase policies, edge functions).");

  /* 10 fake data, 11 localhost links, 16 debug and test accounts */
  const hits = (re, filter = () => true) => { const out = [], seen = new Set(); code.filter(filter).forEach(f => { for (const m of f.text.matchAll(re)) { const e = ev(f, m.index), k = e.file + ":" + e.line; if (seen.has(k)) continue; seen.add(k); out.push(e); if (out.length > 30) return; } }); return out; };
  const notConfig = f => !/config|\.env|vite\.config|next\.config|playwright|setupProxy/.test(f.path);
  const fake = hits(/lorem ipsum|john doe|jane doe|via\.placeholder\.com|placehold\.co|picsum\.photos|dummyjson|jsonplaceholder\.typicode/gi);
  set(10, fake.length ? "warn" : "pass", fake.length ? `${fake.length} places with placeholder or fake data.` : "No placeholder text or fake data found in the code.", fake);
  const local = hits(/https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0)(?::\d+)?[^\s"'`)]*/g, notConfig);
  set(11, local.length ? "fail" : "pass", local.length ? `${local.length} links point to localhost and will break in production.` : "No links to localhost found in the code.", local);
  const testAcc = hits(/(?:password|pass|pwd)\s*[:=]\s*["'](?:test|admin|password|123456|12345678|qwerty|demo)\w*["']|["'](?:test|demo|admin)@(?:test|example|demo)\.com["']/gi);
  const debugOn = hits(/\bdebug\s*:\s*true\b|\bdebugger;/g);
  const logs = hits(/console\.log\(/g);
  set(16, testAcc.length ? "fail" : debugOn.length || logs.length > 20 ? "warn" : "pass",
    [testAcc.length && `${testAcc.length} hard coded test account or password.`, debugOn.length && `${debugOn.length} debug switches left on.`, logs.length > 20 && `${logs.length > 30 ? "30+" : logs.length} console.log calls; remove or replace with real logging.`].filter(Boolean).join(" ") || "No debug mode or test accounts found in the code.", [...testAcc, ...debugOn].slice(0, 8));

  /* 13 error logging, 14 rate limits and cost caps */
  const logger = ["@sentry/nextjs", "@sentry/react", "@sentry/node", "@sentry/browser", "logrocket", "posthog-js", "@highlight-run/next", "pino", "winston", "@datadog/browser-logs", "@bugsnag/js", "rollbar"].find(has);
  const boundary = files.find(f => /(^|\/)app\/(.*\/)?(global-)?error\.(tsx|jsx|js)$/.test(f.path)) || code.find(f => /ErrorBoundary|componentDidCatch|react-error-boundary/.test(f.text));
  set(13, logger && boundary ? "pass" : logger || boundary ? "warn" : "fail", `${logger ? `Error logging with ${logger}.` : "No error logging service found (such as Sentry)."} ${boundary ? "Friendly error page found." : "No error page or error boundary found, users may see a blank screen."}`, boundary ? [{ file: boundary.path, line: 1, text: "error page or boundary" }] : []);
  const limiter = ["@upstash/ratelimit", "express-rate-limit", "rate-limiter-flexible", "limiter", "@arcjet/next", "next-rate-limit"].find(has) || (code.find(f => /rateLimit|ratelimit|RateLimiter/.test(f.text)) ? "custom code" : "");
  if (stack.ai.length) set(14, limiter ? "pass" : "fail", limiter ? `Rate limiting found (${limiter}) for the paid AI API (${stack.ai.join(", ")}). Also set a monthly spend cap with the provider.` : `Paid AI API in use (${stack.ai.join(", ")}) with no rate limiting. One user or bot can run up the bill. Add a limit per user and a spend cap.`);
  else set(14, limiter ? "pass" : "warn", limiter ? `Rate limiting found (${limiter}).` : "No rate limiting found. Add limits to login, sign up and any paid API.");

  /* 23 version control, 24 README */
  const git = fs.existsSync(path.join(root, ".git"));
  const ci = files.some(f => f.path.startsWith(".github/workflows/"));
  set(23, git ? "unclear" : "fail", git ? `The project is in git${ci ? " with automated checks" : ""}. Confirm a second person or a fresh AI session reviewed the code.` : "This folder is not in git. Put it in version control before launch.");
  const readme = files.find(f => /^readme(\.md|\.txt)?$/i.test(f.path));
  if (!readme) set(24, "fail", "No README. Write down how to deploy, where secrets live and who owns what.");
  else if (/bootstrapped with \[?`?create-next-app|This template provides a minimal setup|# React \+ (TypeScript \+ )?Vite|Welcome to your Lovable project/i.test(readme.text)) set(24, "fail", "The README is still the default template. Replace it with deployment steps, where secrets live and owners.", [{ file: readme.path, line: 1, text: lineText(readme.text, 1) }]);
  else { const k = [/deploy/i, /secret|environment|\.env|env var/i, /owner|contact|maintain|on call|team/i].filter(r => r.test(readme.text)).length; set(24, k === 3 ? "pass" : "warn", k === 3 ? "README covers deployment, secrets and owners." : `README is missing ${["deployment steps", "where secrets live", "owners"].filter((_, i) => ![/deploy/i, /secret|environment|\.env|env var/i, /owner|contact|maintain|on call|team/i][i].test(readme.text)).join(" and ")}.`); }

  /* files for the AI review: the riskiest first */
  const score = f => (/(^|\/)app\/.*\/route\.(ts|js)$|(^|\/)pages\/api\//.test(f.path) ? 5 : 0) + (/^(src\/)?middleware\./.test(f.path) ? 5 : 0) + (/^\s*["']use server["']/m.test(f.text) ? 4 : 0) + (/supabase\/functions\//.test(f.path) ? 4 : 0) + (/admin|auth|login|session|account|billing|payment|upload/i.test(f.path) ? 3 : 0) + (/\.(from|rpc)\(["'`][\w]+["'`]\)[\s\S]{0,200}?\.(insert|update|delete|upsert)\(/.test(f.text) ? 2 : 0) + (/service_role|SERVICE_ROLE/.test(f.text) ? 2 : 0);
  const ranked = code.map(f => ({ f, s: score(f) })).filter(x => x.s > 0).sort((a, b) => b.s - a.s);
  const review = ranked.slice(0, 8).map(x => ({ path: x.f.path, content: x.f.text.slice(0, 7000), cut: x.f.text.length > 7000 }));

  /* pages, for the bug tester and the test plan */
  const routes = new Set();
  files.forEach(f => {
    let m = f.path.match(/^(?:src\/)?app\/(.*)page\.(tsx|jsx|js|ts|mdx)$/);
    if (m) routes.add("/" + m[1].split("/").filter(s => s && !/^\(.*\)$/.test(s) && !s.startsWith("@")).join("/"));
    m = f.path.match(/^(?:src\/)?pages\/(?!api\/|_)(.*)\.(tsx|jsx|js|ts)$/);
    if (m) routes.add("/" + m[1].replace(/(^|\/)index$/, ""));
    if (CODE_RE.test(f.path)) for (const r of f.text.matchAll(/<Route[^>]*\spath=["'`]([^"'`]+)["'`]/g)) routes.add(r[1].startsWith("/") ? r[1] : "/" + r[1]);
  });

  return { ok: true, folder: path.basename(root), stack, files: { count: files.length, code: code.length, skipped }, items, review, reviewSkipped: ranked.slice(8).map(x => x.f.path), routes: [...routes].map(r => r.replace(/\/+$/, "") || "/").sort().slice(0, 40), ms: Date.now() - t0 };
}

module.exports = { scan, findSecrets, SECRET_RULES };
