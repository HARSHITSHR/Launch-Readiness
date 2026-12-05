# Launch Readiness

**By Harshit Shroff.** Decide whether a product is ready to launch. Launch Readiness audits a vibecoded app's code and live site, tests it for bugs, asks you for proof of the rest, then a premortem panel of AI reviewers imagines the launch failed. You get a 26 point readiness checklist with evidence, a bug list, a fix list for Jira and a go or no go verdict.

It's one of the four tools in **PM Toolkit**, a free, offline desktop app for product managers, published here as its own app. It runs on a free open model on your own computer through Ollama: no API key, no cost, and nothing leaves your machine.

**Design rule:** code checks the facts, and AI only judges what needs judgement. No agent grades its own work, and any AI claim whose quote is not found in the source is not counted.

Try the **recorded example** on the first screen to see a full run in under a minute, with no model needed.

## How it works

Built for the most common vibecoded stack: **Next.js or React with Vite, Supabase, deployed on Vercel** (what Lovable, Bolt, v0 and Cursor usually produce). Other stacks get fewer automatic checks and more questions.

1. **Product:** paste the PRD (or use your latest Spec Agent PRD), choose the project folder and enter the live or staging address. Both are optional.
2. **Audit**, run automatically:
   * **Code scan** with fixed rules, no AI: secret keys in code and committed .env files, Supabase tables without row level security, misspelled or unused packages, debug mode and test accounts, fake data, localhost links, error logging, rate limits on AI APIs, git and README.
   * **AI code review** of the riskiest files (API routes, server actions, middleware, admin and auth): users reaching other users' data, input validation, admin guards, sessions, limits on paid APIs. Every finding must quote an exact line; if the quote is not in the file, the finding is not counted.
   * **Live check:** HTTPS, security headers, private files such as /.env or /.git that can be downloaded, and secret keys inside the published JavaScript.
   * **Bug tester:** a hidden window visits up to 15 pages and records page errors, failed requests, broken links, slow pages, missing labels and alt text, and layout that overflows a phone screen. It only reads pages: it never submits forms, logs in or downloads.
   * **Test plan agent:** writes main flow and edge case tests (empty states, bad input, double clicks, another user's page) for you to run and mark pass or fail.
3. **Your checks:** answer what no tool can see (backups, monitoring, load test, pilot group, on call person). Each answer needs proof; a yes without proof counts as unconfirmed.
4. **Premortem:** the reviewer panel (customer, support, engineering, security, legal, finance, and optionally operations and a competitor) imagines the launch failed, using your plan and the audit findings. The app merges and scores the risks, and a Chair agent gives its view.
5. **Verdict**, decided by code: a failed critical item (secret keys, users seeing other users' data, row level security, admin pages, backups, rollback and on call) is always **no go**. An unconfirmed critical item allows at best **go with conditions**.

You get a readiness score, the 26 item checklist with the evidence behind each result (file and line, URL, test or your answer), a bug list, the risk heat map, a fix list (CSV for Jira) and the full report as PDF or Word.

This is a readiness check, not a security audit or penetration test. Small local models miss things, which is why everything rules can catch is checked by code.

## Run it on Windows

### What you need

* Windows 10 or 11, ideally 16 GB of RAM (8 GB works with a smaller model)
* About 6 GB of free disk space for the model

### 1. Install the tools (one time)

1. **Node.js:** download the LTS version from nodejs.org and install it with the default options.
2. **Ollama:** download it from ollama.com/download and install it. It runs quietly in the system tray.
3. **A model:** open PowerShell and run:

   ```
   ollama pull qwen2.5:7b
   ```

   On a laptop with 8 GB of RAM, use `qwen2.5:3b` instead. With 16 GB or more, `qwen2.5:14b` gives better results but is slower.

### 2. Start the app

1. Unzip this project, for example to `C:\Projects\launch-readiness`.
2. Open PowerShell in that folder (in File Explorer, click the address bar, type `powershell` and press Enter).
3. Run:

   ```
   npm install
   npm start
   ```

4. The model button at the bottom of the sidebar should show your model with a green dot. If not, open the Ollama app and click it to check again.

### 3. Build an installer

```
npm run dist
```

This creates `dist\Launch Readiness Setup 1.0.0.exe`. Double click it to install. Windows may say **"Windows protected your PC"** because the app is not code signed. Click **More info**, then **Run anyway**.

## Push it to GitHub

1. Create a new repository on github.com named `launch-readiness` (Public, no README).
2. In PowerShell, inside the project folder:

   ```
   git init
   git add .
   git commit -m "Launch Readiness: audit, bug test and premortem a launch on a local model"
   git branch -M main
   git remote add origin https://github.com/YOUR-USERNAME/launch-readiness.git
   git push -u origin main
   ```

3. Optional: create a release on GitHub and attach the `.exe` from the `dist` folder.

`node_modules` and `dist` are in `.gitignore`, so they are never uploaded.

## Files

| File | What it does |
| --- | --- |
| `agents.js` | The AI prompts (code reviewer, test planner, premortem reviewers, Chair) and the call to Ollama |
| `audit.js` | Code scan of a project folder, with fixed rules and no AI |
| `livecheck.js` | Live check of a site and the bug tester |
| `renderer/index.html`, `readiness.js`, `liverules.js` | The screens and the checklist rules |
| `exporter.js` | Builds the PDF and Word downloads, with no extra libraries |
| `main.js`, `preload.js` | The desktop app shell and the safe bridge to the window |
| `renderer/common.js`, `styles.css` | Shared layout, model picker and styles |

## Troubleshooting

| Problem | Fix |
| --- | --- |
| The dot is red: "Ollama not running" | Open the Ollama app from the Start menu, then click the model button and Check again |
| "No model installed" | Run `ollama pull qwen2.5:7b` in PowerShell |
| Answers are slow | Normal on a laptop: a step can take a minute. Use a smaller model such as `qwen2.5:3b` for speed |
| A launch check takes several minutes | The AI review and each panel reviewer run one after another. Choose fewer reviewers, or a smaller model |
| The live check says the site did not respond | Check the address and your internet connection. The live check and bug tester are the only steps that need internet |

## License

Copyright (c) 2026 Harshit Shroff. All rights reserved.

The source code is public for viewing only. Using, copying, modifying or distributing this software requires written permission. See [LICENSE](LICENSE). To request a license, contact me on [LinkedIn](https://www.linkedin.com/in/harshit-shroff29/).
