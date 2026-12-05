// Spec Agent: the four agents and the Ollama call.
// Runs in Electron's main process. Everything stays on this computer.

const ROLE = "You are part of Launch Readiness, a tool that helps product managers decide whether a product is ready to launch. Return ONLY valid JSON, no prose and no code fences around it.";

const AGENTS = {
  pm_review: d => `${ROLE}
You are one reviewer on a premortem panel. Your point of view: ${d.persona.name}. ${d.persona.lens}
Imagine it is three months after launch and the launch FAILED. From your point of view only, explain the most likely ways it failed.
Rules:
1. Up to 4 risks, the most serious first. Be specific to this plan, not generic ("users may not like it" is not allowed).
2. For each risk, copy the exact sentence or phrase from the plan it relates to into "quote", word for word. If the plan never mentions the issue at all, leave "quote" empty: that makes it a gap.
3. likelihood and impact are whole numbers from 1 (low) to 5 (high).
4. The early warning sign must be something a team could actually watch or measure in the first weeks.
${d.context ? `LAUNCH CONTEXT: ${d.context}` : ""}
THE PLAN:
${d.prd}
Return: {"risks":[{"title":"short name","story":"2 sentences: what went wrong and why","likelihood":3,"impact":4,"early_signal":"...","mitigation":"one concrete action","owner":"role who should own it","quote":"exact words from the plan or empty"}]}`,

  pm_chair: d => `${ROLE}
You chair a premortem. Independent reviewers raised the risks below; the app has merged duplicates and scored each as likelihood times impact (1 to 25). You did not write any of them.
Decide:
1. Up to 3 launch blockers: risks that must be handled before launch. Use their ids.
2. Any risk that is too vague to act on, with a one line reason.
3. The verdict: "go", "go_with_conditions" or "no_go", and the conditions that must be met.
4. A watch list of 3 to 5 early warning signals to monitor after launch, each with a threshold and what to do if crossed.
THE PLAN:
${d.prd}
RISK REGISTER:
${d.register}
Return: {"verdict":"go_with_conditions","summary":"2 sentences","blockers":["R1"],"conditions":["..."],"vague":[{"id":"R7","why":"..."}],"watch":[{"signal":"...","threshold":"...","action":"..."}]}`,

  ra_code: d => `${ROLE}
You are a careful security reviewer checking ONE file of a ${d.stack} app before launch. Check only these items:
2 = users can read or change other users' data (queries not limited to the logged in user, ids taken from the request without checking ownership, service role key used for user requests)
4 = input from the request is used without checking it on the server
6 = admin pages or actions that do not check the user's role on the server
7 = sessions and login: missing auth check, tokens kept in localStorage, no expiry
14 = paid or AI API calls with no limit per user
Rules:
1. Report only real problems you can point to. For each, copy ONE exact line of code from the file into "quote", character for character. No quote, no finding.
2. "status" is "fail" for a clear problem and "warn" for a likely one.
3. "fix" is one concrete change a developer can make.
4. If the file has no problems for these items, return an empty list.
FILE: ${d.path}
\`\`\`
${d.content}
\`\`\`
Return: {"findings":[{"item":2,"status":"fail","issue":"one sentence","quote":"exact line of code","fix":"one sentence"}]}`,

  ra_tests: d => `${ROLE}
You are a QA lead writing a short manual test plan for a product about to launch. The PM will run each test by hand and mark it pass or fail.
Write 8 to 10 tests: about half for the main user flows in the plan, and the rest for edge cases: empty states, bad or very long input, a failed network call, double clicking a submit button, using the back button, and a user trying to open another user's page.
Each test needs clear steps a non engineer can follow, and the expected result. Use the real page paths where they help.
THE PLAN:
${d.prd}
PAGES FOUND: ${d.routes || "unknown"}
Return: {"tests":[{"title":"short name","kind":"main","steps":"1. ... 2. ...","expected":"what should happen"}]}
"kind" is "main" or "edge".`
};

// Creative agents run warmer; judges and writers stay steady.
const TEMPS = { pm_review: 0.6, pm_chair: 0.2, ra_code: 0.1, ra_tests: 0.5 };

function parseJson(text) {
  const t = String(text || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  try { return JSON.parse(t); } catch (e) {}
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch (e) {} }
  return null;
}

async function listModels(baseUrl) {
  const r = await fetch(`${baseUrl}/api/tags`);
  if (!r.ok) throw new Error("Ollama answered with an error.");
  const j = await r.json();
  return (j.models || []).map(m => m.name).sort();
}

async function runAgent(name, data, { model, baseUrl }) {
  const build = AGENTS[name];
  if (!build) return { error: "Unknown agent." };
  data = data || {};
  if (JSON.stringify(data).length > 60000) return { error: "Inputs are too long. Keep them under about 8,000 words." };

  let r;
  try {
    r = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model,
        stream: false,
        format: "json",            // Ollama forces valid JSON output
        keep_alive: "15m",         // keep the model loaded between agents
        messages: [{ role: "user", content: build(data) }],
        // Ollama's default context window is small, which would cut off long prompts.
        options: { num_ctx: 8192, num_predict: 4096, temperature: TEMPS[name] ?? 0.3, ...(name === "sim_design" ? { seed: Math.floor(Math.random() * 1e9) } : {}) }
      })
    });
  } catch (e) {
    return { error: "Ollama is not running. Open the Ollama app, then try again.", code: "ollama_down" };
  }

  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 404 || /not found/i.test(j.error || "")) {
      return { error: `The model "${model}" is not installed. In a terminal, run: ollama pull ${model}`, code: "model_missing" };
    }
    return { error: j.error || `Ollama returned an error (${r.status}).` };
  }
  const result = parseJson(j?.message?.content);
  if (!result || typeof result !== "object") {
    return { error: "The model returned an unreadable answer. Try again, or pick a larger model." };
  }
  return { result };
}

module.exports = { runAgent, listModels, parseJson, AGENTS };
