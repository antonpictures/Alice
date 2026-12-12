// Ask Alice side panel.
// One /live socket to the agent on this machine — the same protocol the
// Talk window speaks (bind → user_text → sse deltas, permission asks
// answered here). Attach menu mirrors Chrome's Gemini panel:
// current tab, select from screen, upload files, personal context, skills.
"use strict";

const $ = (id) => document.getElementById(id);
const logEl = $("log");
const statusEl = $("status");
const inputEl = $("input");
const sendBtn = $("send");

const DEFAULT_URL = "ws://127.0.0.1:47833";
let settings = { url: DEFAULT_URL, token: "" };
let ws = null;
let turn = 0;
let busy = false;
let currentAliceEl = null;

const state = {
  shareTab: true,        // current-tab chip ✓ (Gemini shares the tab by default too)
  memory: true,          // Personal Intelligence: her memory of you rides along
  selection: "",         // captured selected text ("Ask about selected text")
  region: null,          // { dataUrl } cropped screen area awaiting send
  files: [],             // [{ name, kind: "image"|"text", dataUrl?, text? }]
  skill: null,           // chosen skill name, rides as an instruction on send
};

function setStatus(text, cls) {
  statusEl.textContent = text;
  statusEl.className = `status ${cls ?? ""}`;
}

function scrollDown() {
  logEl.scrollTop = logEl.scrollHeight;
}
function addMsg(cls, text) {
  $("empty-state")?.remove();
  const div = document.createElement("div");
  div.className = `msg ${cls}`;
  div.textContent = text;
  logEl.appendChild(div);
  scrollDown();
  return div;
}
function aliceBubble() {
  if (currentAliceEl) return currentAliceEl;
  currentAliceEl = addMsg("alice", "");
  return currentAliceEl;
}
function endTurn() {
  busy = false;
  currentAliceEl = null;
  sendBtn.disabled = false;
  refreshChips();
}

// ── connection ─────────────────────────────────────────────────────────────
async function loadSettings() {
  try {
    const saved = await chrome.storage.local.get(["url", "token"]);
    settings = {
      url: String(saved.url || DEFAULT_URL).trim() || DEFAULT_URL,
      token: String(saved.token || ""),
    };
  } catch { /* defaults stand */ }
  $("agent-url").value = settings.url;
  $("agent-token").value = settings.token;
}

function connect() {
  ws?.close();
  const base = settings.url.replace(/^http/, "ws").replace(/\/$/, "");
  const chat = `askalice-${Math.random().toString(36).slice(2, 10)}`;
  const url = `${base}/live?chat=${chat}${settings.token ? `&token=${encodeURIComponent(settings.token)}` : ""}`;
  setStatus("connecting…");
  ws = new WebSocket(url);
  ws.addEventListener("open", () => {
    setStatus("connected — ask away", "ok");
    ws.send(JSON.stringify({ t: "bind", agentId: null, cwd: "" }));
    refreshTabInfo();
  });
  ws.addEventListener("message", (ev) => onMessage(String(ev.data)));
  ws.addEventListener("close", () => {
    setStatus("disconnected — is the agent running? (OpenLive.command)", "err");
    busy = false;
    currentAliceEl = null;
    sendBtn.disabled = false;
  });
  ws.addEventListener("error", () => setStatus("connection error", "err"));
}

function onMessage(raw) {
  let m;
  try { m = JSON.parse(raw); } catch { return; }
  if (m.t === "permission") return permissionAsk(m);
  if (m.t === "tool_bridge") {
    ws?.send(JSON.stringify({ t: "tool_bridge_result", reqId: m.reqId, output: "ok" }));
    return;
  }
  if (m.t === "need_frame") {
    ws?.send(JSON.stringify({ t: "frame_response", reqId: m.reqId, failed: true }));
    return;
  }
  if (m.t === "sse" && m.event) {
    const e = m.event;
    if (e.type === "text_delta" && e.text) {
      const el = aliceBubble();
      el.textContent += e.text;
      scrollDown();
    } else if (e.type === "done") {
      endTurn();
    } else if (e.type === "error") {
      addMsg("sys", e.message || "something went wrong");
      endTurn();
    }
  }
}

function permissionAsk(m) {
  $("empty-state")?.remove();
  const box = document.createElement("div");
  box.className = "perm";
  const q = document.createElement("div");
  q.className = "q";
  q.textContent = m.question || "Alice wants to do something. Allow it?";
  const opts = document.createElement("div");
  opts.className = "opts";
  const answer = (optionId) => {
    ws?.send(JSON.stringify({ t: "permission_response", reqId: m.reqId, optionId }));
    box.remove();
  };
  for (const o of m.options ?? []) {
    const b = document.createElement("button");
    b.textContent = o.label || o.id;
    const kind = String(o.kind ?? "");
    if (o.id === "allow_always" || kind.startsWith("allow")) b.className = "primary";
    b.addEventListener("click", () => answer(o.id));
    opts.appendChild(b);
  }
  box.append(q, opts);
  logEl.appendChild(box);
  scrollDown();
}

// ── tab context (background worker) ────────────────────────────────────────
function askWorker(msg) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(msg, (r) => resolve(r ?? {}));
    } catch {
      resolve({});
    }
  });
}

let tabInfo = { title: "", url: "" };
async function refreshTabInfo() {
  const info = await askWorker({ kind: "tab-info" });
  tabInfo = { title: info.title ?? "", url: info.url ?? "" };
  state.selection = String(info.selection ?? "");
  $("menu-tab-label").textContent =
    (tabInfo.title ? tabInfo.title.slice(0, 34) : "Current tab") + " · Current tab";
  refreshChips();
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refreshTabInfo();
});
window.addEventListener("focus", refreshTabInfo);

// Crop a full-tab capture to a CSS-pixel rect (content.js coords).
async function cropToDataUrl(dataUrl, rect) {
  const img = await new Promise((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = reject;
    i.src = dataUrl;
  });
  const scaleX = img.naturalWidth / (rect.viewW || img.naturalWidth);
  const scaleY = img.naturalHeight / (rect.viewH || img.naturalHeight);
  const sx = Math.max(0, Math.round(rect.x * scaleX));
  const sy = Math.max(0, Math.round(rect.y * scaleY));
  const sw = Math.max(1, Math.round(rect.w * scaleX));
  const sh = Math.max(1, Math.round(rect.h * scaleY));
  const canvas = document.createElement("canvas");
  canvas.width = sw;
  canvas.height = sh;
  canvas.getContext("2d").drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
  return canvas.toDataURL("image/jpeg", 0.82);
}

// ── chips ──────────────────────────────────────────────────────────────────
function refreshChips() {
  const any = state.selection || state.region || state.files.length;
  $("chips").classList.toggle("hidden", !any);
  $("selection-chip").classList.toggle("hidden", !state.selection);
  $("region-chip").classList.toggle("hidden", !state.region);
  $("file-chip").classList.toggle("hidden", !state.files.length);
  if (state.files.length === 1) $("file-label").textContent = state.files[0].name;
  if (state.files.length > 1) $("file-label").textContent = `${state.files.length} files`;
}
$("selection-x").addEventListener("click", () => { state.selection = ""; refreshChips(); });
$("region-x").addEventListener("click", () => { state.region = null; refreshChips(); });
$("file-x").addEventListener("click", () => { state.files = []; refreshChips(); });

// ── attach menu ────────────────────────────────────────────────────────────
const menu = $("attach-menu");
function setMenu(open) {
  menu.classList.toggle("hidden", !open);
  if (open) {
    $("attach-main").classList.remove("hidden");
    $("attach-skills").classList.add("hidden");
    refreshTabInfo();
  }
}
$("attach-btn").addEventListener("click", () => setMenu(menu.classList.contains("hidden")));
document.addEventListener("click", (e) => {
  if (!menu.classList.contains("hidden") && !menu.contains(e.target) && e.target.id !== "attach-btn") {
    setMenu(false);
  }
});

$("menu-tab").addEventListener("click", () => {
  state.shareTab = !state.shareTab;
  $("menu-tab-check").textContent = state.shareTab ? "✓" : "";
  $("menu-tab").setAttribute("aria-checked", String(state.shareTab));
});

$("menu-memory").addEventListener("click", () => {
  state.memory = !state.memory;
  $("memory-switch").classList.toggle("on", state.memory);
  $("menu-memory").setAttribute("aria-checked", String(state.memory));
  $("memory-hint").textContent = state.memory
    ? "Her memory of you rides along on every ask."
    : "She answers from this conversation and the page only — no personal recall.";
});

$("menu-region").addEventListener("click", async () => {
  setMenu(false);
  addMsg("sys", "Drag a rectangle on the page to select an area… (Esc cancels)");
  const r = await askWorker({ kind: "select-region" });
  if (r?.error) { addMsg("sys", `Screen select failed: ${r.error}`); return; }
  if (r?.cancelled || !r.rect) { addMsg("sys", "Screen selection cancelled."); return; }
  // The capture is full-window; crop to the dragged rect.
  const dataUrl = await cropToDataUrl(r.dataUrl, {
    ...r.rect,
    viewW: r.rect.vw,
    viewH: r.rect.vh,
  }).catch(() => r.dataUrl);
  state.region = { dataUrl };
  refreshChips();
  inputEl.focus();
});

$("file-input").addEventListener("change", async (e) => {
  setMenu(false);
  for (const file of e.target.files ?? []) {
    if (file.type.startsWith("image/")) {
      const dataUrl = await new Promise((res) => {
        const rd = new FileReader();
        rd.onload = () => res(String(rd.result));
        rd.onerror = () => res("");
        rd.readAsDataURL(file);
      });
      if (dataUrl) state.files.push({ name: file.name, kind: "image", dataUrl });
    } else {
      const text = (await file.text().catch(() => "")).slice(0, 20_000);
      if (text) state.files.push({ name: file.name, kind: "text", text });
    }
  }
  e.target.value = "";
  refreshChips();
  inputEl.focus();
});

// Skills submenu: her real skill list from the agent's /skills route.
$("menu-skills").addEventListener("click", async () => {
  $("attach-main").classList.add("hidden");
  $("attach-skills").classList.remove("hidden");
  const listEl = $("skill-list");
  listEl.innerHTML = `<div class="attach-hint">loading her skills…</div>`;
  try {
    const httpBase = settings.url.replace(/^ws/, "http").replace(/\/$/, "");
    const headers = settings.token ? { "x-openlive-secret": settings.token } : {};
    const res = await fetch(`${httpBase}/skills`, { headers });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const skills = (data.skills ?? []).filter((s) => s.enabled !== false);
    listEl.innerHTML = "";
    if (!skills.length) {
      listEl.innerHTML = `<div class="attach-hint">No skills installed on the agent.</div>`;
      return;
    }
    for (const s of skills) {
      const b = document.createElement("button");
      b.className = "attach-row";
      b.innerHTML = `<span class="attach-ico">▤</span><span class="attach-label"></span>`;
      b.querySelector(".attach-label").textContent = s.name;
      b.title = s.description ?? "";
      b.addEventListener("click", () => {
        state.skill = s.name;
        setMenu(false);
        addMsg("sys", `Skill “${s.name}” will ride on your next message.`);
        inputEl.focus();
      });
      const d = document.createElement("div");
      d.className = "skill-desc";
      d.textContent = s.description ?? "";
      d.style.padding = "0 10px 4px 40px";
      listEl.append(b, d);
    }
  } catch (err) {
    listEl.innerHTML = `<div class="attach-hint">Couldn't reach her skills (agent down?): ${String(err?.message ?? err)}</div>`;
  }
});
$("skills-back").addEventListener("click", () => {
  $("attach-skills").classList.add("hidden");
  $("attach-main").classList.remove("hidden");
});

// ── send ───────────────────────────────────────────────────────────────────
function dataUrlParts(dataUrl) {
  const m = /^data:([^;]+);base64,(.*)$/.exec(dataUrl ?? "");
  return m ? { mime: m[1], data: m[2] } : null;
}

async function send(text) {
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    addMsg("sys", "Not connected to Alice — check the agent is running, then reconnect (⚙).");
    return;
  }
  busy = true;
  sendBtn.disabled = true;
  const frames = [];
  const notes = [];

  if (state.skill) {
    notes.push(`Use your "${state.skill}" skill for this request.`);
    state.skill = null;
  }
  if (state.memory) {
    notes.push("[Personal context on: answer using what you remember about the owner, where it helps.]");
  }
  if (state.shareTab) {
    const info = await askWorker({ kind: "tab-info" });
    tabInfo = { title: info.title ?? tabInfo.title, url: info.url ?? tabInfo.url };
    if (info.selection) state.selection = String(info.selection);
    if (tabInfo.title || tabInfo.url) {
      notes.push(`[Sharing the current tab: ${tabInfo.title} — ${tabInfo.url}]`);
    }
    const cap = await askWorker({ kind: "capture-tab" });
    const parts = dataUrlParts(cap?.dataUrl);
    if (parts && !cap.error) frames.push({ ...parts, source: "screen" });
  }
  if (state.region) {
    const parts = dataUrlParts(state.region.dataUrl);
    if (parts) frames.push({ ...parts, source: "attachment" });
    notes.push("[The attached image is an area the owner selected on the screen.]");
    state.region = null;
  }
  if (state.selection) {
    notes.push(`[Selected text on the page]\n${state.selection.slice(0, 2000)}`);
    state.selection = "";
  }
  for (const f of state.files) {
    if (f.kind === "image") {
      const parts = dataUrlParts(f.dataUrl);
      if (parts) frames.push({ ...parts, source: "attachment" });
    } else {
      notes.push(`[File: ${f.name}]\n${f.text}`);
    }
  }
  state.files = [];

  const full = [...notes, text].filter(Boolean).join("\n\n");
  addMsg("me", text);
  turn += 1;
  ws.send(JSON.stringify({
    t: "user_text",
    text: full,
    typed: true,
    turn,
    ...(frames.length ? { frames } : {}),
  }));
  refreshChips();
  // Safety: never strand the composer if a done event is missed.
  setTimeout(() => { if (busy) endTurn(); }, 10 * 60_000);
}

$("composer").addEventListener("submit", (e) => {
  e.preventDefault();
  const text = inputEl.value.trim();
  if (!text || busy) return;
  inputEl.value = "";
  inputEl.style.height = "auto";
  send(text);
});
inputEl.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    $("composer").requestSubmit();
  }
});
inputEl.addEventListener("input", () => {
  inputEl.style.height = "auto";
  inputEl.style.height = `${Math.min(inputEl.scrollHeight, 120)}px`;
});

// ── settings ───────────────────────────────────────────────────────────────
$("settings-btn").addEventListener("click", () => {
  $("settings").classList.toggle("hidden");
});
$("reconnect").addEventListener("click", async () => {
  settings = {
    url: $("agent-url").value.trim() || DEFAULT_URL,
    token: $("agent-token").value.trim(),
  };
  try { await chrome.storage.local.set(settings); } catch { /* ephemeral panel */ }
  connect();
});

// ── boot ───────────────────────────────────────────────────────────────────
loadSettings().then(connect);
refreshTabInfo();
inputEl.focus();
