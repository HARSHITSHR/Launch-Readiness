// Shared helpers for Launch Readiness: model picker, escaping, saving files.
window.PMT = (() => {
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

  /* ---------- sidebar, shared by every page ---------- */
  const ICONS = {
    home: '<path d="M3 11l9-7 9 7v8.5a1.5 1.5 0 0 1-1.5 1.5H15v-6H9v6H4.5A1.5 1.5 0 0 1 3 19.5z"/>',
    spec: '<rect x="5" y="3" width="14" height="18" rx="2.5"/><path d="M9 8h6M9 12h6M9 16h3.5"/>',
    sim: '<circle cx="8.5" cy="9" r="3"/><circle cx="16" cy="9" r="3"/><path d="M3 19c.8-3 2.9-4.5 5.5-4.5S13.2 16 14 19M13 15.2c.9-.5 1.9-.7 3-.7 2.6 0 4.7 1.5 5 4.5"/>',
    pre: '<path d="M12 3l8 3.5V12c0 4.4-3.3 8-8 9-4.7-1-8-4.6-8-9V6.5z"/><path d="M12 8v5M12 16.2v.3"/>',
    dec: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'
  };
  const icon = (k, cls = "") => `<span class="ti ${k} ${cls}"><svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[k]}</svg></span>`;
  const page = document.body.dataset.page || "home";
  const nav = [["pre", "index.html", "Launch Readiness"]];
  const side = $("side");
  if (side) side.innerHTML = `
    <a class="brand" href="index.html"><span class="brand-mark"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="8" height="8" rx="2" fill="none" stroke="#fff" stroke-width="2"/><rect x="13" y="3" width="8" height="8" rx="2" fill="none" stroke="#fff" stroke-width="2"/><rect x="3" y="13" width="8" height="8" rx="2" fill="none" stroke="#fff" stroke-width="2"/><rect x="13" y="13" width="8" height="8" rx="2" fill="#a5b4fc"/></svg></span><span><b>Launch Readiness</b><span>by Harshit Shroff</span></span></a>
    <div class="nav-label">TOOLS</div>
    <nav class="nav">${nav.map(([k, href, label]) => `<a href="${href}" ${k === page ? 'aria-current="page"' : ""}>${icon(k)}<span class="l">${label}</span></a>`).join("")}</nav>
    <div class="side-foot"><button class="model-btn" id="modelBtn" aria-haspopup="dialog" aria-expanded="false"><span class="dot" id="mdot"></span><span style="min-width:0"><small>Local model</small><span id="mlabel">Checking</span></span></button></div>`;
  if (!$("modelPop")) document.body.insertAdjacentHTML("beforeend", `<div class="pop" id="modelPop" role="dialog" aria-label="Local model" hidden>
    <p class="pop-title">Local model</p><p class="muted small" id="mstatus">Checking Ollama</p>
    <label class="field-label" for="msel">Model</label><select id="msel"></select>
    <p class="muted small">Bigger models give better answers but take longer.</p>
    <div class="row"><button class="btn quiet" id="mrefresh">Check again</button><button class="btn" id="mclose">Done</button></div></div>`);

  /* ---------- recent work, kept on this computer ---------- */
  const RKEY = "pmt_recent";
  const recent = () => { try { return JSON.parse(localStorage.getItem(RKEY) || "[]"); } catch (e) { return []; } };
  const addRecent = item => { try { const list = [{ ...item, at: Date.now() }, ...recent().filter(r => !(r.tool === item.tool && r.title === item.title && item.tool === "dec"))].slice(0, 8); localStorage.setItem(RKEY, JSON.stringify(list)); } catch (e) { /* storage unavailable */ } };
  const state = { ok: null, models: [], current: "" };
  const listeners = [];

  async function check() {
    if (!window.specAgent) {
      Object.assign(state, { ok: false, models: [] });
      if ($("mlabel")) $("mlabel").textContent = "Open in the Launch Readiness app";
      if ($("mdot")) $("mdot").className = "dot off";
      listeners.forEach(f => f(state));
      return state;
    }
    const st = await window.specAgent.status();
    Object.assign(state, { ok: st.ok, models: st.models || [], current: st.current });
    if (st.ok && state.models.length && !state.models.includes(state.current)) state.current = await window.specAgent.setModel(state.models[0]);
    const ready = st.ok && state.models.length;
    if ($("mdot")) $("mdot").className = "dot " + (ready ? "on" : "off");
    if ($("mlabel")) $("mlabel").textContent = !st.ok ? "Ollama not running" : !state.models.length ? "No model installed" : state.current;
    if ($("mstatus")) $("mstatus").textContent = !st.ok ? "Ollama isn't running. Open the Ollama app, then check again." : !state.models.length ? "No models yet. In PowerShell run: ollama pull qwen2.5:7b" : "Connected to Ollama on this computer.";
    if ($("msel")) { $("msel").innerHTML = state.models.map(m => `<option ${m === state.current ? "selected" : ""}>${esc(m)}</option>`).join(""); $("msel").disabled = !state.models.length; }
    listeners.forEach(f => f(state));
    return state;
  }

  function initPicker() {
    const pop = $("modelPop"), btn = $("modelBtn");
    if (!pop || !btn) return;
    const close = () => { pop.hidden = true; btn.setAttribute("aria-expanded", "false"); };
    btn.onclick = () => { pop.hidden = !pop.hidden; btn.setAttribute("aria-expanded", String(!pop.hidden)); if (!pop.hidden) check(); };
    $("mclose").onclick = close;
    $("mrefresh").onclick = check;
    $("msel").onchange = async e => { state.current = await window.specAgent.setModel(e.target.value); $("mlabel").textContent = state.current; };
    document.addEventListener("keydown", e => { if (e.key === "Escape" && !pop.hidden) close(); });
  }

  function banner() {
    if (state.ok === false) return `<div class="notice bad">Ollama isn't running, so the tools can't think yet. Open the Ollama app from the Start menu, then check again.<div class="row"><button class="btn quiet" data-act="checkModel">Check again</button></div></div>`;
    if (state.ok && !state.models.length) return `<div class="notice warn">Ollama is running but no model is installed yet. Open PowerShell and run <b>ollama pull qwen2.5:7b</b>, then check again.<div class="row"><button class="btn quiet" data-act="checkModel">Check again</button></div></div>`;
    return "";
  }

  async function ask(agent, data) {
    if (!window.specAgent) throw new Error("Open this inside the Launch Readiness app.");
    const r = await window.specAgent.run(agent, data);
    if (!r || r.error) { const err = new Error(r?.error || "No answer from the model."); err.code = r?.code; throw err; }
    return r.result;
  }

  async function exportFile(kind, blocks, name) {
    if (!window.specAgent) return { error: "Open this inside the Launch Readiness app to save files." };
    return kind === "pdf" ? window.specAgent.exportPdf(blocks, name) : window.specAgent.exportDocx(blocks, name);
  }

  initPicker();
  /* ---------- text helpers shared by the tools ---------- */
  const norm = s => String(s || "").toLowerCase().replace(/[^a-z0-9%₹]+/g, " ").trim();
  const STOP = new Set(["that", "this", "with", "they", "their", "from", "have", "will", "only", "about", "would", "could", "should", "there", "which", "when", "what", "into", "than", "then", "them", "were", "been", "also", "more", "most", "some", "such", "very", "your", "ours"]);
  const words = t => new Set(norm(t).split(" ").filter(w => w.length > 3 && !STOP.has(w)));
  const similar = (a, b) => { const A = words(a), B = words(b); if (!A.size || !B.size) return 0; let n = 0; A.forEach(w => { if (B.has(w)) n++; }); return n / Math.min(A.size, B.size); };
  const inText = (quote, text) => { const q = norm(quote); return q.length > 6 && norm(text).includes(q); };
  const store = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } } };
  const stepper = (labels, current) => `<ol class="stepper" aria-label="Progress">${labels.map((l, i) => `<li class="${i + 1 < current ? "done" : i + 1 === current ? "now" : ""}" ${i + 1 === current ? 'aria-current="step"' : ""}><span class="n">${i + 1 < current ? "✓" : i + 1}</span><span class="l">${l}</span></li>`).join("")}</ol>`;

  return { norm, words, similar, inText, store, stepper, $, esc, icon, state, check, banner, ask, exportFile, recent, addRecent, onModel: f => listeners.push(f) };
})();
