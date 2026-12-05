// Launch Readiness desktop: Electron main process.
const { app, BrowserWindow, ipcMain, shell, dialog } = require("electron");
const path = require("path");
const fs = require("fs");
const { runAgent, listModels } = require("./agents");
const { toHtml, toDocx } = require("./exporter");
const audit = require("./audit");
const live = require("./livecheck");

const DEFAULTS = { model: "qwen2.5:7b", baseUrl: "http://127.0.0.1:11434" };
let settings = { ...DEFAULTS };
const settingsFile = () => path.join(app.getPath("userData"), "settings.json");

function loadSettings() {
  try { settings = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(settingsFile(), "utf8")) }; } catch (e) { settings = { ...DEFAULTS }; }
}
function saveSettings() {
  try { fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2)); } catch (e) { /* not critical */ }
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1300,
    height: 900,
    minWidth: 400,
    minHeight: 600,
    title: "Launch Readiness",
    backgroundColor: "#e7e4df",
    autoHideMenuBar: true,
    icon: path.join(__dirname, "build", "icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  win.loadFile(path.join(__dirname, "renderer", "index.html"));

  // Open web links in the normal browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (!url.startsWith("file://")) { e.preventDefault(); if (url.startsWith("https://")) shell.openExternal(url); }
  });
}

ipcMain.handle("agent:run", async (_e, payload) => {
  const { agent, data } = payload || {};
  return runAgent(String(agent || ""), data, settings);
});

ipcMain.handle("ollama:status", async () => {
  try {
    const models = await listModels(settings.baseUrl);
    return { ok: true, models, current: settings.model };
  } catch (e) {
    return { ok: false, models: [], current: settings.model };
  }
});

// Save the PRD as PDF or Word. The user picks where in a normal Save window.
const safeName = s => String(s || "PRD").replace(/[\\/:*?"<>|]+/g, "").replace(/\s+/g, " ").trim().slice(0, 80) || "PRD";
async function askWhere(win, name, ext, label) {
  const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath("documents"), `${safeName(name)}.${ext}`), filters: [{ name: label, extensions: [ext] }] });
  return r.canceled ? null : r.filePath;
}
ipcMain.handle("export:pdf", async (e, { blocks, name }) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const file = await askWhere(win, name, "pdf", "PDF document");
  if (!file) return { canceled: true };
  const pdfWin = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } });
  try {
    await pdfWin.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(toHtml(blocks || [])));
    const data = await pdfWin.webContents.printToPDF({ pageSize: "A4", printBackground: true, margins: { marginType: "none" } });
    fs.writeFileSync(file, data);
    return { ok: true, file };
  } catch (err) { return { error: "Could not create the PDF: " + err.message }; }
  finally { pdfWin.destroy(); }
});
ipcMain.handle("export:docx", async (e, { blocks, name }) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const file = await askWhere(win, name, "docx", "Word document");
  if (!file) return { canceled: true };
  try { fs.writeFileSync(file, toDocx(blocks || [])); return { ok: true, file }; }
  catch (err) { return { error: "Could not save the Word file. If it is open in Word, close it and try again." }; }
});
ipcMain.handle("export:show", async (_e, file) => { if (typeof file === "string" && fs.existsSync(file)) shell.showItemInFolder(file); });

/* ---------- Launch Readiness: folder scan, live check, bug tester ---------- */
ipcMain.handle("audit:pickFolder", async e => {
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), { title: "Choose the project folder", properties: ["openDirectory"] });
  return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
});
ipcMain.handle("audit:scan", async (_e, folder) => {
  try { return audit.scan(String(folder || "")); } catch (err) { return { error: "The scan failed: " + err.message }; }
});
ipcMain.handle("audit:probe", async (_e, url) => {
  try { return await live.probe(String(url || "")); } catch (err) { return { error: "The live check failed: " + err.message }; }
});
ipcMain.handle("audit:crawl", async (e, url) => {
  try { return await live.crawl(BrowserWindow, String(url || ""), { maxPages: 15, onProgress: p => { if (!e.sender.isDestroyed()) e.sender.send("audit:progress", p); } }); }
  catch (err) { return { error: "The bug tester failed: " + err.message }; }
});

ipcMain.handle("settings:setModel", async (_e, model) => {
  if (typeof model === "string" && model.trim()) { settings.model = model.trim(); saveSettings(); }
  return settings.model;
});

app.whenReady().then(() => {
  loadSettings();
  createWindow();
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
