import * as vscode from "vscode";
import { ChatAttachment, ChatSession, ChatTurn, ContextMode, OllamaModel } from "../types";

export interface ChatSendPayload {
  text: string;
  history: ChatTurn[];
  sessionId: string;
  contextMode: ContextMode;
  attachments: ChatAttachment[];
  autoMemory: boolean;
}

export interface ChatViewState {
  activeModel: string;
  models: OllamaModel[];
  embeddingModel: string;
  embeddingModels: string[];
  autoMemory: boolean;
  extensionVersion?: string;
  sessions: ChatSession[];
  activeSessionId?: string;
  currentContextMode?: ContextMode;
  draftPrompt?: string;
}

export interface ChatViewHandlers {
  onSend(payload: ChatSendPayload): Promise<void>;
  onStopGeneration(): Promise<void>;
  onSetActiveModel(modelName: string): Promise<void>;
  onSetEmbeddingModel(modelName: string): Promise<void>;
  onRefreshModels(): Promise<void>;
  onPersistSessions(
    sessions: ChatSession[],
    activeSessionId?: string,
    contextMode?: ContextMode,
    draftPrompt?: string,
    deletedSessionIds?: string[]
  ): Promise<void>;
  onInsertCode(code: string): Promise<void>;
  onApplyCodeToExisting(code: string, language: string): Promise<void>;
  onApplyCodeToNew(code: string, language: string): Promise<void>;
  onOpenCitation(path: string, startLine: number, endLine: number): Promise<void>;
  onReviewEdit(undoId: string): Promise<void>;
  onUndoEdit(undoId: string): Promise<void>;
  onKeepEdit(undoId: string): Promise<void>;
  getState(): Promise<ChatViewState>;
}

export class ChatViewProvider implements vscode.WebviewViewProvider {
  static readonly viewType = "codeContinuumAI.chatView";
  private view?: vscode.WebviewView;

  constructor(private readonly extensionUri: vscode.Uri, private readonly handlers: ChatViewHandlers) {}

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;
    webviewView.webview.options = { enableScripts: true, localResourceRoots: [this.extensionUri] };
    webviewView.webview.html = this.getHtml();
    webviewView.webview.onDidReceiveMessage((message) => { void this.handleMessage(message); });
  }

  async focus(): Promise<void> {
    await vscode.commands.executeCommand("workbench.view.extension.codeContinuumAI");
  }

  setBusy(busy: boolean): void {
    this.postMessage({ type: "busy", busy });
  }

  appendAssistantToken(token: string): void {
    this.postMessage({ type: "assistantToken", token });
  }

  completeAssistantMessage(fullText: string): void {
    this.postMessage({ type: "assistantDone", text: fullText });
  }

  showEditApplied(undoId: string, files: string[]): void {
    this.postMessage({ type: "editApplied", undoId, files });
  }

  showEditUndone(files: string[]): void {
    this.postMessage({ type: "editUndone", files });
  }

  showError(message: string): void {
    this.postMessage({ type: "error", message });
  }

  async refreshState(): Promise<void> {
    const state = await this.handlers.getState();
    this.postMessage({ type: "state", state });
  }

  private async handleMessage(message: any): Promise<void> {
    switch (message?.type) {
      case "ready":
        await this.refreshState();
        return;
      case "send":
        await this.handlers.onSend({
          text: String(message.text ?? ""),
          history: Array.isArray(message.history) ? message.history : [],
          sessionId: String(message.sessionId ?? ""),
          contextMode: ["model-only", "model-rag", "model-rag-memory"].includes(String(message.contextMode)) ? message.contextMode : "model-rag-memory",
          attachments: Array.isArray(message.attachments) ? message.attachments : [],
          autoMemory: Boolean(message.autoMemory)
        });
        return;
      case "stop":
        await this.handlers.onStopGeneration();
        return;
      case "setModel":
        await this.handlers.onSetActiveModel(String(message.model ?? ""));
        await this.refreshState();
        return;
      case "setEmbeddingModel":
        await this.handlers.onSetEmbeddingModel(String(message.model ?? ""));
        await this.refreshState();
        return;
      case "refreshModels":
        await this.handlers.onRefreshModels();
        await this.refreshState();
        return;
      case "persistSessions":
        await this.handlers.onPersistSessions(
          Array.isArray(message.sessions) ? message.sessions : [],
          message.activeSessionId ? String(message.activeSessionId) : undefined,
          ["model-only", "model-rag", "model-rag-memory"].includes(String(message.contextMode)) ? message.contextMode : undefined,
          typeof message.draftPrompt === "string" ? message.draftPrompt : undefined,
          Array.isArray(message.deletedSessionIds) ? message.deletedSessionIds.map((x: unknown) => String(x)) : undefined
        );
        return;
      case "insertCode":
        await this.handlers.onInsertCode(String(message.code ?? ""));
        return;
      case "applyCodeToExisting":
        await this.handlers.onApplyCodeToExisting(String(message.code ?? ""), String(message.language ?? "text"));
        return;
      case "applyCodeToNew":
        await this.handlers.onApplyCodeToNew(String(message.code ?? ""), String(message.language ?? "text"));
        return;
      case "openCitation":
        await this.handlers.onOpenCitation(
          String(message.path ?? ""),
          Number.parseInt(String(message.startLine ?? "1"), 10) || 1,
          Number.parseInt(String(message.endLine ?? "1"), 10) || 1
        );
        return;
      case "reviewEdit":
        await this.handlers.onReviewEdit(String(message.undoId ?? ""));
        return;
      case "undoEdit":
        await this.handlers.onUndoEdit(String(message.undoId ?? ""));
        return;
      case "keepEdit":
        await this.handlers.onKeepEdit(String(message.undoId ?? ""));
        return;
      default:
        return;
    }
  }

  private postMessage(message: unknown): void {
    this.view?.webview.postMessage(message);
  }

  private getHtml(): string {
    const nonce = String(Date.now());
    return String.raw`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <style>
    :root { --muted: color-mix(in srgb, var(--vscode-editor-foreground) 65%, transparent); --chat-outline:#f59e0b; }
    body { font-family: Segoe UI,sans-serif; margin:0; color:var(--vscode-editor-foreground); background:var(--vscode-sideBar-background); }
    .root { height:100vh; display:grid; grid-template-rows:auto auto 1fr auto; gap:10px; padding:10px; box-sizing:border-box; }
    .header { display:flex; align-items:center; justify-content:space-between; font-size:12px; text-transform:uppercase; }
    .header-actions { display:flex; gap:6px; }
    button,select,textarea,input { font:inherit; border-radius:8px; border:1px solid var(--vscode-dropdown-border); background:var(--vscode-input-background); color:var(--vscode-input-foreground); }
    .btn-icon { width:28px; height:28px; cursor:pointer; }
    .sessions,.thread,.composer { border:none; border-radius:0; background:transparent; }
    .edit-decision { display:none; border:1px solid var(--vscode-panel-border); border-radius:10px; background:color-mix(in srgb,var(--vscode-button-background) 14%, var(--vscode-editor-background)); padding:9px 10px; font-size:12px; }
    .edit-decision-title { font-weight:600; margin-bottom:6px; }
    .edit-decision-files { color:var(--muted); margin-bottom:8px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
    .edit-decision-actions { display:flex; gap:8px; }
    .edit-decision-actions button { border-radius:8px; padding:4px 10px; cursor:pointer; }
    .sessions-head { display:flex; justify-content:space-between; padding:4px 2px 6px 2px; font-size:12px; font-weight:600; border-bottom:1px solid var(--vscode-panel-border); }
    .sessions-list { max-height:180px; overflow:auto; }
    .session-item { padding:8px 6px; border-left:2px solid transparent; cursor:pointer; display:flex; align-items:center; justify-content:space-between; gap:8px; }
    .session-item.active { border-left-color:var(--vscode-button-background); background:color-mix(in srgb,var(--vscode-button-background) 20%, transparent); }
    .session-main { min-width:0; }
    .session-title { font-size:13px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
    .session-meta { font-size:11px; color:var(--muted); margin-top:2px; }
    .session-del { width:22px; height:22px; border-radius:6px; border:1px solid var(--vscode-panel-border); background:transparent; color:var(--muted); cursor:pointer; flex:0 0 auto; }
    .session-del:hover { border-color:#ef4444; color:#ef4444; }
    .thread { padding:8px 2px; overflow:auto; }
    .msg { margin-bottom:10px; padding:8px; border-radius:8px; }
    .msg.user { background:color-mix(in srgb,var(--vscode-button-background) 20%, transparent); white-space:pre-wrap; }
    .msg.assistant { background:color-mix(in srgb,var(--vscode-editor-background) 80%, #0f172a 20%); }
    .assistant-stream { white-space:pre-wrap; font-family:Consolas,'Courier New',monospace; font-size:12px; margin:0; line-height:1.45; }
    .assistant-stream-text { white-space:pre-wrap; font-size:12px; margin:0 0 8px 0; line-height:1.45; }
    .md-text p { margin:0 0 8px 0; white-space:pre-wrap; }
    .md-text ul { margin:0 0 8px 18px; padding:0; }
    .md-text code { font-family:Consolas,'Courier New',monospace; border:1px solid var(--vscode-panel-border); border-radius:4px; padding:1px 4px; }
    .code-wrap { border:1px solid var(--vscode-panel-border); border-radius:8px; overflow:hidden; margin:8px 0; }
    .code-wrap.streaming { border-style:dashed; }
    .code-head { display:flex; justify-content:space-between; align-items:center; padding:6px 8px; font-size:11px; color:var(--muted); border-bottom:1px solid var(--vscode-panel-border); }
    .code-lang-tab { display:inline-flex; align-items:center; border:1px solid var(--vscode-panel-border); border-radius:999px; padding:2px 8px; font-weight:600; letter-spacing:.3px; font-size:10px; text-transform:uppercase; background:color-mix(in srgb,var(--vscode-button-background) 18%, transparent); color:var(--vscode-editor-foreground); }
    .code-actions { display:flex; gap:6px; flex-wrap:wrap; }
    .code-actions button { font-size:11px; padding:2px 6px; cursor:pointer; }
    .code-body { margin:0; padding:10px; overflow:auto; white-space:pre; font-family:Consolas,'Courier New',monospace; font-size:12px; min-height:124px; max-height:420px; }
    .tok-keyword{color:#c792ea}.tok-string{color:#ecc48d}.tok-comment{color:#6a9955}.tok-number{color:#f78c6c}.tok-fn{color:#82aaff}.tok-type{color:#4ec9b0}
    .citations { margin-top:6px; display:flex; flex-wrap:wrap; gap:6px; }
    .citation-chip { font-size:11px; padding:3px 8px; border-radius:999px; border:1px solid var(--vscode-panel-border); background:var(--vscode-editor-background); color:var(--muted); cursor:pointer; }
    .citation-chip:hover { border-color:var(--chat-outline); color:var(--vscode-editor-foreground); }
    .reasoning-panel { margin-top:8px; border:1px solid var(--vscode-panel-border); border-radius:8px; overflow:hidden; }
    .reasoning-panel summary { cursor:pointer; padding:7px 9px; font-size:12px; color:var(--muted); background:color-mix(in srgb,var(--vscode-editor-background) 75%, #0ea5e9 25%); user-select:none; }
    .reasoning-body { margin:0; padding:9px; white-space:pre-wrap; font-family:Consolas,'Courier New',monospace; font-size:12px; border-top:1px solid var(--vscode-panel-border); }
    .followups { margin-top:8px; border:1px solid var(--vscode-panel-border); border-radius:8px; padding:8px; background:color-mix(in srgb,var(--vscode-editor-background) 84%, #22c55e 16%); }
    .followups-title { font-size:12px; color:var(--muted); margin-bottom:6px; }
    .followups-list { display:flex; gap:6px; flex-wrap:wrap; }
    .followup-btn { border:1px solid var(--vscode-panel-border); background:var(--vscode-editor-background); color:var(--vscode-editor-foreground); padding:4px 8px; border-radius:999px; font-size:12px; cursor:pointer; text-align:left; }
    .followup-btn:hover { border-color:var(--chat-outline); }
    .empty,.status,.hint { color:var(--muted); font-size:12px; }
    .thinking { display:inline-flex; align-items:center; gap:5px; padding:2px 0; }
    .thinking-dot { width:6px; height:6px; border-radius:50%; background:var(--vscode-editor-foreground); opacity:.35; animation:thinkingPulse 1.2s infinite ease-in-out; }
    .thinking-dot:nth-child(2) { animation-delay:.18s; }
    .thinking-dot:nth-child(3) { animation-delay:.36s; }
    .status-thinking { display:inline-flex; align-items:center; gap:6px; }
    .status-thinking .thinking-dot { width:5px; height:5px; }
    @keyframes thinkingPulse { 0%, 80%, 100% { opacity:.25; transform:translateY(0); } 40% { opacity:1; transform:translateY(-2px); } }
    .composer { position:relative; padding:8px 0 0 0; display:grid; gap:8px; border-top:1px solid var(--vscode-panel-border); }
    .toolbar { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr) minmax(0,1fr) auto; gap:8px; align-items:end; }
    .toolbar label { font-size:11px; color:var(--muted); display:grid; gap:4px; min-width:0; }
    .toolbar-label { font-size:11px; color:var(--muted); }
    .attach-group { display:grid; gap:4px; align-content:end; min-width:122px; }
    select { width:100%; padding:5px 6px; }
    textarea { width:100%; min-height:62px; max-height:160px; resize:vertical; padding:8px; box-sizing:border-box; border:2px solid var(--chat-outline); }
    textarea:focus { outline:none; box-shadow:0 0 0 1px var(--chat-outline); }
    .row { display:flex; gap:8px; align-items:center; }
    .send { padding:6px 12px; border:none; background:var(--vscode-button-background); color:var(--vscode-button-foreground); cursor:pointer; }
    .stop { padding:6px 12px; border:1px solid #ef4444; background:transparent; color:#ef4444; cursor:pointer; display:none; }
    .stop:disabled { opacity:.5; cursor:default; }
    .attach { padding:0 10px; height:30px; cursor:pointer; display:inline-flex; align-items:center; justify-content:center; gap:6px; white-space:nowrap; border-color:color-mix(in srgb,var(--chat-outline) 60%, var(--vscode-panel-border)); width:100%; }
    .attachments { display:flex; flex-wrap:wrap; gap:6px; }
    .chip { display:inline-flex; align-items:center; gap:6px; padding:3px 8px; border-radius:999px; font-size:11px; border:1px solid var(--vscode-panel-border); }
    .chip button { border:none; background:transparent; padding:0; cursor:pointer; color:var(--vscode-editor-foreground); }
    .autocomplete { position:absolute; left:8px; right:8px; bottom:120px; border:1px solid var(--vscode-panel-border); border-radius:8px; overflow:auto; background:var(--vscode-editor-background); z-index:20; max-height:220px; display:none; }
    .ac-item { display:flex; justify-content:space-between; align-items:center; gap:8px; padding:6px 10px; font-size:13px; cursor:pointer; }
    .ac-item.active { background:color-mix(in srgb,var(--vscode-button-background) 35%, transparent); }
    .ac-main { display:grid; gap:2px; }
    .ac-desc,.ac-tag { font-size:11px; color:var(--muted); }
  </style>
</head>
<body>
  <div class="root">
    <div class="header">
      <div>Chat</div>
      <div class="header-actions">
        <span id="extVersion" class="status" title="Extension version"></span>
        <button id="newSession" class="btn-icon" title="New Session" aria-label="Create new chat session">+</button>
        <button id="refreshModels" class="btn-icon" title="Refresh Models" aria-label="Refresh installed models">&#8635;</button>
      </div>
    </div>

    <div class="sessions">
      <div class="sessions-head"><span>Sessions</span><span id="sessionCount" class="status"></span></div>
      <div id="sessions" class="sessions-list" role="list"></div>
    </div>

    <div id="thread" class="thread" role="log" aria-live="polite" aria-relevant="additions text"></div>

    <div class="composer">
      <div class="toolbar">
        <label>Context<select id="contextMode" aria-label="Context mode"><option value="model-only">Model only</option><option value="model-rag">Model + RAG</option><option value="model-rag-memory" selected>Model + RAG + Memory</option></select></label>
        <label>Model<select id="model" aria-label="Active chat model"></select></label>
        <label>Embedding<select id="embeddingModel" aria-label="Embedding model"></select></label>
        <div class="attach-group">
          <span class="toolbar-label">Files</span>
          <button id="attach" class="attach" title="Attach files and images" aria-label="Attach files and images"><span>+</span><span>Add files</span></button>
        </div>
      </div>

      <div id="attachments" class="attachments"></div>
      <textarea id="prompt" aria-label="Chat prompt" placeholder="Use @file:path, @selection, @diagnostics or /help"></textarea>
      <div id="autocomplete" class="autocomplete" role="listbox" aria-label="Suggestions" aria-hidden="true"></div>
      <div class="row">
        <button id="send" class="send" aria-label="Send message">Send</button>
        <button id="stop" class="stop" title="Stop generation" aria-label="Stop generation">Stop</button>
        <label><input id="autoMemory" type="checkbox" checked aria-label="Auto memory update" /> Auto Memory</label>
        <span id="status" class="status" aria-live="polite"></span>
      </div>
      <div class="hint">Slash: /help /index /memory /models /files /device /new /clear. Mentions: @file:path @selection @diagnostics @activeFile @workspace. Add files sends text/image context to RAG + vision.</div>
      <input id="fileInput" type="file" multiple accept="image/*,.md,.txt,.json,.yaml,.yml,.ts,.tsx,.js,.jsx,.py,.go,.java,.c,.cpp,.cs,.rs,.toml,.ini,.xml" aria-label="Select files to attach" style="display:none" />
    </div>
  </div>

  <script nonce="${nonce}">    const vscode = acquireVsCodeApi();
    const modelEl = document.getElementById("model");
    const embeddingEl = document.getElementById("embeddingModel");
    const contextModeEl = document.getElementById("contextMode");
    const threadEl = document.getElementById("thread");
    const promptEl = document.getElementById("prompt");
    const sendEl = document.getElementById("send");
    const stopEl = document.getElementById("stop");
    const statusEl = document.getElementById("status");
    const autoMemoryEl = document.getElementById("autoMemory");
    const refreshModelsEl = document.getElementById("refreshModels");
    const extVersionEl = document.getElementById("extVersion");
    const newSessionEl = document.getElementById("newSession");
    const sessionCountEl = document.getElementById("sessionCount");
    const sessionsEl = document.getElementById("sessions");
    const attachBtnEl = document.getElementById("attach");
    const fileInputEl = document.getElementById("fileInput");
    const attachmentsEl = document.getElementById("attachments");
    const autocompleteEl = document.getElementById("autocomplete");

    let state = { sessions: [], activeSessionId: null };
    let activeAssistantTurnId = null;
    let draftAttachments = [];
    let isBusy = false;
    let streamRenderQueued = false;
    let draftHydrated = false;
    let deletedSessionIdsQueue = [];
    let persistTimer = null;

    const slashSuggestions = [
      { value: "/help", desc: "Show commands and mentions", tag: "@local" },
      { value: "/index", desc: "Index workspace for retrieval", tag: "@local" },
      { value: "/memory", desc: "Update project memory now", tag: "@local" },
      { value: "/models", desc: "List installed models", tag: "@local" },
      { value: "/files", desc: "List workspace files", tag: "@local" },
      { value: "/device", desc: "Show detected device profile", tag: "@local" },
      { value: "/new", desc: "Create a new chat session", tag: "@ui" },
      { value: "/clear", desc: "Clear current session messages", tag: "@ui" }
    ];

    const mentionSuggestions = [
      { value: "@selection", desc: "Attach current editor selection", tag: "@workspace" },
      { value: "@file:", desc: "Reference a file by relative path", tag: "@workspace" },
      { value: "@diagnostics", desc: "Attach active file diagnostics", tag: "@workspace" },
      { value: "@activeFile", desc: "Attach current active file content", tag: "@workspace" },
      { value: "@workspace", desc: "Attach workspace file map", tag: "@workspace" }
    ];

    let acItems = [];
    let acIndex = 0;

    function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
    function deriveTitle(text) { const c = text.replace(/\s+/g, " ").trim(); return c.slice(0, 48) || "New Session"; }
    function createSession(seed = "") { return { id: uid(), title: seed ? deriveTitle(seed) : "New Session", turns: [], createdAt: Date.now(), updatedAt: Date.now() }; }
    function activeSession() { return state.sessions.find((s) => s.id === state.activeSessionId) || null; }
    function ensureSession() { if (!state.sessions.length) { const s = createSession(); state.sessions = [s]; state.activeSessionId = s.id; } }
    function humanAgo(ts) { const min = Math.floor((Date.now() - ts) / 60000); if (min < 1) return "just now"; if (min < 60) return min + " min ago"; const hr = Math.floor(min / 60); if (hr < 24) return hr + " hr ago"; return Math.floor(hr / 24) + " day ago"; }
    function persist() {
      const deletedSessionIds = deletedSessionIdsQueue.slice();
      deletedSessionIdsQueue = [];
      vscode.postMessage({
        type: "persistSessions",
        sessions: state.sessions,
        activeSessionId: state.activeSessionId,
        contextMode: contextModeEl.value,
        draftPrompt: promptEl.value,
        deletedSessionIds
      });
    }
    function persistDebounced(delayMs = 650) {
      if (persistTimer) return;
      persistTimer = setTimeout(() => {
        persistTimer = null;
        persist();
      }, delayMs);
    }
    function cancelPendingPersist() {
      if (!persistTimer) return;
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    function basename(p) { const parts = p.replace(/\\/g, "/").split("/"); return parts[parts.length - 1] || p; }
    function escapeHtml(value) { return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }

    function inlineMarkdown(text) {
      let out = escapeHtml(text);
      const tick = String.fromCharCode(96);
      out = out.replace(new RegExp(tick + "([^" + tick + "]+)" + tick, "g"), "<code>$1</code>");
      out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
      out = out.replace(/\*([^*]+)\*/g, "<em>$1</em>");
      return out;
    }

    function markdownToHtml(text) {
      const lines = String(text || "").replace(/\r/g, "").split("\n");
      const html = [];
      let inBulletList = false;
      let inOrderedList = false;
      const closeLists = () => {
        if (inBulletList) {
          html.push("</ul>");
          inBulletList = false;
        }
        if (inOrderedList) {
          html.push("</ol>");
          inOrderedList = false;
        }
      };
      for (const rawLine of lines) {
        const line = rawLine.trimEnd();
        if (!line.trim()) { closeLists(); continue; }
        if (/^###\s+/.test(line)) { closeLists(); html.push("<h3>" + inlineMarkdown(line.replace(/^###\s+/, "")) + "</h3>"); continue; }
        if (/^##\s+/.test(line)) { closeLists(); html.push("<h2>" + inlineMarkdown(line.replace(/^##\s+/, "")) + "</h2>"); continue; }
        if (/^#\s+/.test(line)) { closeLists(); html.push("<h1>" + inlineMarkdown(line.replace(/^#\s+/, "")) + "</h1>"); continue; }
        if (/^[-*]\s+/.test(line)) {
          if (inOrderedList) {
            html.push("</ol>");
            inOrderedList = false;
          }
          if (!inBulletList) { html.push("<ul>"); inBulletList = true; }
          html.push("<li>" + inlineMarkdown(line.replace(/^[-*]\s+/, "")) + "</li>");
          continue;
        }
        if (/^\d+\.\s+/.test(line)) {
          if (inBulletList) {
            html.push("</ul>");
            inBulletList = false;
          }
          if (!inOrderedList) { html.push("<ol>"); inOrderedList = true; }
          html.push("<li>" + inlineMarkdown(line.replace(/^\d+\.\s+/, "")) + "</li>");
          continue;
        }
        closeLists();
        html.push("<p>" + inlineMarkdown(line) + "</p>");
      }
      closeLists();
      return html.join("");
    }

    function parseCitations(text) {
      const regex = /\[([^\]\n:]+(?:\/[^\]\n:]+)*):(\d+)-(\d+)\]/g;
      const citations = [];
      let cleaned = text;
      let m;
      while ((m = regex.exec(text)) !== null) citations.push({ path: m[1], start: m[2], end: m[3], full: m[0] });
      for (const c of citations) cleaned = cleaned.replace(c.full, "").replace(/\s{2,}/g, " ");
      cleaned = cleaned.replace(/Citations:\s*$/gim, "").replace(/\n{3,}/g, "\n\n").trim();
      const uniq = [];
      const seen = new Set();
      citations.forEach((c) => { const key = c.path + ":" + c.start + "-" + c.end; if (!seen.has(key)) { seen.add(key); uniq.push(c); } });
      return { cleaned, citations: uniq };
    }

    function extractThinkingSections(text) {
      const source = String(text || "");
      let cleaned = source;
      const thinking = [];

      const thinkTag = /<think>([\s\S]*?)<\/think>/gi;
      let m;
      while ((m = thinkTag.exec(cleaned)) !== null) {
        const value = String(m[1] || "").trim();
        if (value) thinking.push(value);
      }
      cleaned = cleaned.replace(thinkTag, "").trim();

      const fence = String.fromCharCode(96, 96, 96);
      const thinkFence = new RegExp(fence + "(?:thinking|reasoning)\\s*([\\s\\S]*?)" + fence, "gi");
      while ((m = thinkFence.exec(cleaned)) !== null) {
        const value = String(m[1] || "").trim();
        if (value) thinking.push(value);
      }
      cleaned = cleaned.replace(thinkFence, "").trim();

      if (!cleaned && thinking.length) {
        return { cleaned: source, thinking: [] };
      }
      return { cleaned, thinking };
    }

    function extractFollowUps(text) {
      const lines = String(text || "").replace(/\r/g, "").split("\n");
      const followUps = [];
      const remove = new Set();
      let heading = -1;
      for (let i = 0; i < lines.length; i += 1) {
        const trimmed = lines[i].trim();
        if (/^(#{1,6}\s*)?(follow[- ]?up|next)\s+(questions?|prompts?)\s*:?\s*$/i.test(trimmed)) {
          heading = i;
          remove.add(i);
          break;
        }
      }

      if (heading >= 0) {
        for (let i = heading + 1; i < lines.length; i += 1) {
          const trimmed = lines[i].trim();
          if (!trimmed) {
            remove.add(i);
            continue;
          }
          if (/^#{1,6}\s+/.test(trimmed) || /^Citations:\s*$/i.test(trimmed)) {
            break;
          }
          const bullet = trimmed.match(/^[-*]\s+(.+)$/);
          const numbered = trimmed.match(/^\d+\.\s+(.+)$/);
          const plainQuestion = /\?$/.test(trimmed) ? trimmed : "";
          const candidate = (bullet?.[1] || numbered?.[1] || plainQuestion).trim();
          if (!candidate) break;
          followUps.push(candidate);
          remove.add(i);
          if (followUps.length >= 6) break;
        }
      } else {
        for (let i = lines.length - 1; i >= 0; i -= 1) {
          const trimmed = lines[i].trim();
          if (!trimmed) continue;
          if (/^#{1,6}\s+/.test(trimmed) || /^Citations:\s*$/i.test(trimmed)) continue;
          if (!/\?$/.test(trimmed)) break;
          followUps.unshift(trimmed.replace(/^[-*\d.\s]+/, "").trim());
          remove.add(i);
          if (followUps.length >= 4) break;
        }
      }

      const cleaned = lines
        .filter((_, idx) => !remove.has(idx))
        .join("\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
      return { cleaned, followUps };
    }

    function hasFenceMarkers(text) {
      const tick = String.fromCharCode(96);
      return new RegExp("(^|\\n)\\s{0,3}[" + tick + "~]{3,}").test(String(text || ""));
    }

    function parseCodeBlocks(text) {
      const src = String(text || "").replace(/\r/g, "");
      const lines = src.split("\n");
      const segments = [];
      let textBuf = [];
      let codeBuf = [];
      let inCode = false;
      let fenceChar = "";
      let fenceLen = 0;
      let lang = "text";
      const tick = String.fromCharCode(96);
      const openFence = new RegExp("^\\s{0,3}([" + tick + "~]{3,})(.*)$");

      const flushText = () => {
        if (!textBuf.length) return;
        segments.push({ type: "text", text: textBuf.join("\n") });
        textBuf = [];
      };
      const flushCode = () => {
        segments.push({ type: "code", lang, code: codeBuf.join("\n") });
        codeBuf = [];
      };

      for (const line of lines) {
        if (!inCode) {
          const open = line.match(openFence);
          if (open) {
            flushText();
            inCode = true;
            fenceChar = open[1][0];
            fenceLen = open[1].length;
            const tail = String(open[2] || "").trim();
            const langToken = tail.split(/\s+/)[0] || "";
            lang = /^[A-Za-z0-9_+.#-]+$/.test(langToken) ? langToken : "text";
            continue;
          }
          textBuf.push(line);
          continue;
        }

        const close = new RegExp(
          "^\\s{0,3}" +
            (fenceChar === tick ? tick : "~") +
            "{" +
            String(fenceLen) +
            ",}\\s*$",
        );
        if (close.test(line)) {
          flushCode();
          inCode = false;
          fenceChar = "";
          fenceLen = 0;
          lang = "text";
          continue;
        }
        codeBuf.push(line);
      }

      if (inCode) {
        flushCode();
      }
      flushText();
      return segments;
    }

    function isLikelyCodeLine(line) {
      const t = String(line || "").trim();
      if (!t) return false;
      if (/^[-*]\s+/.test(t)) return false;
      if (/^\d+\.\s+/.test(t)) return false;
      if (/^(import|from|export|const|let|var|function|class|interface|type|def|return|if|else|for|while|try|except|public|private|protected|using|namespace|package)\b/.test(t)) return true;
      if (/^#include\b/.test(t)) return true;
      if (/^\s*[{[\]()};]+\s*$/.test(t)) return true;
      const symbolHits = (t.match(/[{}()[\];=<>]/g) || []).length;
      if (symbolHits >= 3) return true;
      if (/=>/.test(t)) return true;
      if (/^[a-zA-Z_][a-zA-Z0-9_]*\s*\(.*\)\s*[:{]?$/.test(t)) return true;
      if (/^\s*[A-Za-z_][A-Za-z0-9_]*\s*=\s*.+$/.test(t)) return true;
      return false;
    }

    function parseUnfencedCodeBlocks(text) {
      const lines = String(text || "").replace(/\r/g, "").split("\n");
      const segments = [];
      let textBuf = [];
      let codeBuf = [];
      let codeRun = 0;

      const flushText = () => {
        if (!textBuf.length) return;
        segments.push({ type: "text", text: textBuf.join("\n") });
        textBuf = [];
      };
      const flushCode = () => {
        if (!codeBuf.length) return;
        segments.push({ type: "code", lang: "text", code: codeBuf.join("\n") });
        codeBuf = [];
        codeRun = 0;
      };

      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        if (isLikelyCodeLine(line)) {
          codeRun += 1;
          if (codeRun >= 2 && textBuf.length) {
            flushText();
          }
          codeBuf.push(line);
          continue;
        }

        if (codeBuf.length >= 3) {
          flushCode();
          textBuf.push(line);
          continue;
        }

        if (codeBuf.length) {
          textBuf.push(...codeBuf);
          codeBuf = [];
          codeRun = 0;
        }
        textBuf.push(line);
      }

      if (codeBuf.length >= 3) {
        flushCode();
      } else if (codeBuf.length) {
        textBuf.push(...codeBuf);
      }
      flushText();
      return segments;
    }

    function looksLikeCode(text) {
      const lines = String(text || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      if (lines.length < 3) {
        const single = String(text || "").trim();
        const denseHits = (single.match(/\b(import|from|def|class|return|function|const|let|var|model\.|layers\.|Dense|Conv2D|MaxPooling2D)\b/g) || []).length;
        return single.length > 120 && denseHits >= 4;
      }
      const patterns = [/^(import|from|export|const|let|var|function|class|interface|type)\b/, /^(def|class|return|if|elif|else|for|while|try|except)\b/, /^(public|private|protected|package)\b/, /^#include\b/, /=>/, /[{;}()]/];
      let score = 0;
      for (const line of lines.slice(0, 20)) if (patterns.some((p) => p.test(line))) score += 1;
      return score >= 3;
    }

    function looksLikeMarkdownDoc(text) {
      const src = String(text || "");
      const lines = src.split(/\r?\n/);
      const fence = String.fromCharCode(96, 96, 96);
      const mdHits = lines.filter((l) => /^(#{1,6}\s+|[-*]\s+|\d+\.\s+)/.test(l.trim())).length + (src.includes(fence) ? 1 : 0);
      const codeHits = (src.match(/\b(import|from|def|class|return|function|const|let|var|public|private|model\.|layers\.)\b/g) || []).length;
      return mdHits >= 3 && mdHits >= codeHits + 1;
    }

    function highlightCode(code, lang) {
      return escapeHtml(code || "");
    }

    function normalizeLanguageTag(lang, code) {
      const normalized = String(lang || "").toLowerCase().trim();
      if (normalized && normalized !== "text" && normalized !== "plain") return normalized;
      const source = String(code || "");
      if (/^\s*[{[]/.test(source) && /"\w+"\s*:/.test(source)) return "json";
      if (/^\s*#include\b/m.test(source)) return "cpp";
      if (/^\s*(def |class |import )/m.test(source)) return "python";
      if (/^\s*(package |import .* from |const |let |function )/m.test(source)) return "ts";
      if (/^\s*(public |private |protected |using )/m.test(source)) return "csharp";
      if (/^\s*(SELECT|INSERT|UPDATE|DELETE)\b/i.test(source)) return "sql";
      if (/^\s*[-\w]+\s*:\s*.+/m.test(source) && !/[;{}]/.test(source)) return "yaml";
      return "text";
    }

    function createThinkingNode() {
      const wrap = document.createElement("div");
      wrap.className = "thinking";
      wrap.innerHTML = "<span class='thinking-dot'></span><span class='thinking-dot'></span><span class='thinking-dot'></span>";
      return wrap;
    }

    function createCodeCard(seg, options = {}) {
      const streaming = Boolean(options.streaming);
      const includeActions = Boolean(options.includeActions);

      const wrap = document.createElement("div");
      wrap.className = "code-wrap" + (streaming ? " streaming" : "");

      const head = document.createElement("div");
      head.className = "code-head";

      const langTag = normalizeLanguageTag(seg.lang, seg.code);
      const lang = document.createElement("span");
      lang.className = "code-lang-tab";
      lang.textContent = langTag;
      head.appendChild(lang);

      if (includeActions) {
        const actions = document.createElement("div");
        actions.className = "code-actions";

        const copyBtn = document.createElement("button");
        copyBtn.textContent = "Copy";
        copyBtn.onclick = async () => { try { await navigator.clipboard.writeText(seg.code); } catch {} };

        const insertBtn = document.createElement("button");
        insertBtn.textContent = "Insert";
        insertBtn.onclick = () => vscode.postMessage({ type: "insertCode", code: seg.code });

        const existingBtn = document.createElement("button");
        existingBtn.textContent = "Apply -> file";
        existingBtn.onclick = () => vscode.postMessage({ type: "applyCodeToExisting", code: seg.code, language: langTag });

        const newBtn = document.createElement("button");
        newBtn.textContent = "Apply -> new";
        newBtn.onclick = () => vscode.postMessage({ type: "applyCodeToNew", code: seg.code, language: langTag });

        actions.appendChild(copyBtn);
        actions.appendChild(insertBtn);
        actions.appendChild(existingBtn);
        actions.appendChild(newBtn);
        head.appendChild(actions);
      }

      const pre = document.createElement("pre");
      pre.className = "code-body";
      const lineCount = String(seg.code || "").split(/\r?\n/).length;
      const minHeight = Math.min(380, Math.max(124, lineCount * 18));
      pre.style.minHeight = String(minHeight) + "px";
      const codeEl = document.createElement("code");
      codeEl.innerHTML = highlightCode(seg.code, langTag);
      pre.appendChild(codeEl);

      wrap.appendChild(head);
      wrap.appendChild(pre);
      return wrap;
    }

    function renderAssistantStreaming(container, raw) {
      const text = String(raw || "");
      const hasFence = hasFenceMarkers(text);
      let segments = [];
      if (hasFence) {
        segments = parseCodeBlocks(text);
      } else {
        segments = parseUnfencedCodeBlocks(text);
      }
      const hasCode = segments.some((s) => s.type === "code");
      if (!hasCode) {
        container.innerHTML = "";
        const pre = document.createElement("pre");
        pre.className = "assistant-stream";
        pre.textContent = text;
        container.appendChild(pre);
        return;
      }

      container.innerHTML = "";
      segments.forEach((seg) => {
        if (seg.type === "text") {
          if (!seg.text.trim()) return;
          const t = document.createElement("div");
          t.className = "assistant-stream-text";
          t.textContent = seg.text;
          container.appendChild(t);
          return;
        }
        container.appendChild(createCodeCard(seg, { streaming: true, includeActions: true }));
      });
    }

    function queueStreamRender() {
      if (streamRenderQueued) return;
      streamRenderQueued = true;
      setTimeout(() => {
        streamRenderQueued = false;
        const s = activeSession();
        if (!s || !activeAssistantTurnId || !isBusy) return;
        const t = s.turns.find((x) => x.id === activeAssistantTurnId);
        if (!t) return;
        const node = threadEl.querySelector('[data-turn-id="' + activeAssistantTurnId + '"]');
        if (!node) {
          renderThread();
          return;
        }
        renderAssistantStreaming(node, t.content || "");
        threadEl.scrollTop = threadEl.scrollHeight;
      }, 45);
    }

    function renderAssistantRich(container, raw) {
      container.innerHTML = "";
      const extracted = extractThinkingSections(raw || "");
      const parsed = parseCitations(extracted.cleaned || "");
      const withFollowUps = extractFollowUps(parsed.cleaned || "");
      const hasFence = hasFenceMarkers(withFollowUps.cleaned || "");
      let segments = hasFence
        ? parseCodeBlocks(withFollowUps.cleaned || "")
        : parseUnfencedCodeBlocks(withFollowUps.cleaned || "");
      segments = segments.flatMap((seg) => {
        if (seg.type === "code" && normalizeLanguageTag(seg.lang, seg.code) === "text" && looksLikeMarkdownDoc(seg.code)) {
          return [{ type: "text", text: seg.code }];
        }
        return [seg];
      });
      if (!hasFence && !segments.some((s) => s.type === "code")) {
        segments = parseUnfencedCodeBlocks(withFollowUps.cleaned || "");
      }
      if (!segments.some((s) => s.type === "code") && looksLikeCode(withFollowUps.cleaned || "")) {
        segments = [{ type: "code", lang: "text", code: withFollowUps.cleaned || "" }];
      }

      if (!segments.length) {
        const empty = document.createElement("div");
        empty.className = "md-text";
        empty.textContent = raw || "";
        container.appendChild(empty);
      }

      segments.forEach((seg) => {
        if (seg.type === "text") {
          if (!seg.text.trim()) return;
          const textNode = document.createElement("div");
          textNode.className = "md-text";
          textNode.innerHTML = markdownToHtml(seg.text.trim());
          container.appendChild(textNode);
          return;
        }

        container.appendChild(createCodeCard(seg, { includeActions: true }));
      });

      if (parsed.citations.length) {
        const row = document.createElement("div");
        row.className = "citations";
        parsed.citations.forEach((c) => {
          const chip = document.createElement("button");
          chip.className = "citation-chip";
          chip.textContent = basename(c.path);
          chip.title = c.path + ":" + c.start + "-" + c.end;
          chip.onclick = () => vscode.postMessage({ type: "openCitation", path: c.path, startLine: Number(c.start), endLine: Number(c.end) });
          row.appendChild(chip);
        });
        container.appendChild(row);
      }

      if (withFollowUps.followUps.length) {
        const panel = document.createElement("div");
        panel.className = "followups";

        const title = document.createElement("div");
        title.className = "followups-title";
        title.textContent = "Suggested follow-ups";
        panel.appendChild(title);

        const list = document.createElement("div");
        list.className = "followups-list";
        withFollowUps.followUps.forEach((question) => {
          const btn = document.createElement("button");
          btn.className = "followup-btn";
          btn.textContent = question;
          btn.title = "Use this as next prompt";
          btn.onclick = () => {
            const prefix = promptEl.value.trim() ? (promptEl.value.trim() + "\n") : "";
            promptEl.value = prefix + question;
            promptEl.focus();
            persist();
          };
          list.appendChild(btn);
        });
        panel.appendChild(list);
        container.appendChild(panel);
      }

      if (extracted.thinking.length) {
        const details = document.createElement("details");
        details.className = "reasoning-panel";
        const summary = document.createElement("summary");
        summary.textContent = "Model thinking";
        details.appendChild(summary);

        const body = document.createElement("pre");
        body.className = "reasoning-body";
        body.textContent = extracted.thinking.join("\n\n");
        details.appendChild(body);
        container.appendChild(details);
      }
    }

    function renderAttachments() {
      attachmentsEl.innerHTML = "";
      draftAttachments.forEach((a) => {
        const chip = document.createElement("span");
        chip.className = "chip";
        chip.innerHTML = "<span>" + a.name + "</span>";
        const rm = document.createElement("button");
        rm.textContent = "x";
        rm.onclick = () => { draftAttachments = draftAttachments.filter((x) => x.id !== a.id); renderAttachments(); };
        chip.appendChild(rm);
        attachmentsEl.appendChild(chip);
      });
    }

    function renderSessions() {
      ensureSession();
      const ordered = [...state.sessions].sort((a, b) => b.updatedAt - a.updatedAt);
      sessionCountEl.textContent = String(ordered.length);
      sessionsEl.innerHTML = "";
      ordered.forEach((s) => {
        const item = document.createElement("div");
        item.className = "session-item" + (s.id === state.activeSessionId ? " active" : "");
        const main = document.createElement("div");
        main.className = "session-main";
        main.innerHTML = "<div class='session-title'>" + s.title + "</div><div class='session-meta'>" + humanAgo(s.updatedAt) + " - " + s.turns.length + " messages</div>";
        const del = document.createElement("button");
        del.className = "session-del";
        del.textContent = "x";
        del.title = "Delete session and its memory";
        del.setAttribute("aria-label", "Delete session and its memory");
        del.onclick = (event) => {
          event.stopPropagation();
          const remaining = state.sessions.filter((x) => x.id !== s.id);
          deletedSessionIdsQueue.push(s.id);
          state.sessions = remaining;
          if (state.activeSessionId === s.id) {
            state.activeSessionId = remaining[0]?.id ?? null;
            activeAssistantTurnId = null;
          }
          if (!state.sessions.length) {
            const fresh = createSession();
            state.sessions = [fresh];
            state.activeSessionId = fresh.id;
          }
          render();
          persist();
        };

        item.appendChild(main);
        item.appendChild(del);
        item.onclick = () => { state.activeSessionId = s.id; activeAssistantTurnId = null; render(); persist(); };
        sessionsEl.appendChild(item);
      });
    }

    function renderThread() {
      ensureSession();
      const s = activeSession();
      threadEl.innerHTML = "";
      if (!s || !s.turns.length) {
        threadEl.innerHTML = "<div class='empty'>Start a conversation. Context is retained even if model changes.</div>";
        return;
      }
      s.turns.forEach((t) => {
        const el = document.createElement("div");
        el.className = "msg " + t.role;
        el.dataset.turnId = t.id;
        if (t.role === "assistant" && t.id !== activeAssistantTurnId) {
          renderAssistantRich(el, t.content);
        } else if (t.role === "assistant" && t.id === activeAssistantTurnId) {
          if (isBusy && !String(t.content || "").trim()) {
            el.appendChild(createThinkingNode());
          } else if (isBusy) {
            renderAssistantStreaming(el, t.content || "");
          } else {
            renderAssistantRich(el, t.content || "");
          }
        } else {
          el.textContent = t.content;
        }
        threadEl.appendChild(el);
      });
      threadEl.scrollTop = threadEl.scrollHeight;
    }

    function render() { renderSessions(); renderThread(); renderAttachments(); }

    function setThinkingState(busy) {
      isBusy = Boolean(busy);
      sendEl.disabled = isBusy;
      stopEl.disabled = !isBusy;
      stopEl.style.display = isBusy ? "inline-flex" : "none";
      statusEl.innerHTML = isBusy
        ? "<span class='status-thinking'>Thinking<span class='thinking-dot'></span><span class='thinking-dot'></span><span class='thinking-dot'></span></span>"
        : "";
      renderThread();
    }

    function hideAutocomplete() {
      autocompleteEl.style.display = "none";
      autocompleteEl.setAttribute("aria-hidden", "true");
      acItems = [];
      acIndex = 0;
    }

    function showAutocomplete(items) {
      acItems = items;
      acIndex = 0;
      autocompleteEl.innerHTML = "";
      items.forEach((item, idx) => {
        const row = document.createElement("div");
        row.className = "ac-item" + (idx === acIndex ? " active" : "");
        row.setAttribute("role", "option");
        row.setAttribute("aria-selected", idx === acIndex ? "true" : "false");
        row.innerHTML = "<div class=\"ac-main\"><div>" + item.value + "</div><div class=\"ac-desc\">" + item.desc + "</div></div><div class=\"ac-tag\">" + item.tag + "</div>";
        row.onclick = () => applyAutocomplete(idx);
        autocompleteEl.appendChild(row);
      });
      autocompleteEl.style.display = "block";
      autocompleteEl.setAttribute("aria-hidden", "false");
    }

    function refreshAutocompleteActive() {
      const rows = Array.from(autocompleteEl.querySelectorAll(".ac-item"));
      rows.forEach((el, idx) => {
        el.classList.toggle("active", idx === acIndex);
        el.setAttribute("aria-selected", idx === acIndex ? "true" : "false");
      });
      const active = rows[acIndex];
      if (active && typeof active.scrollIntoView === "function") {
        active.scrollIntoView({ block: "nearest" });
      }
    }

    function currentTokenInfo() {
      const start = promptEl.selectionStart ?? promptEl.value.length;
      const before = promptEl.value.slice(0, start);
      const match = before.match(/(?:^|\s)([@/][^\s]*)$/);
      if (!match) return undefined;
      const token = match[1];
      const tokenStart = before.lastIndexOf(token);
      return { token, tokenStart, cursor: start };
    }

    function applyAutocomplete(index) {
      const info = currentTokenInfo();
      if (!info) return;
      const item = acItems[index];
      if (!item) return;
      const before = promptEl.value.slice(0, info.tokenStart);
      const after = promptEl.value.slice(info.cursor);
      const suffix = item.value.endsWith(":") ? "" : " ";
      promptEl.value = before + item.value + suffix + after;
      const pos = (before + item.value + suffix).length;
      promptEl.setSelectionRange(pos, pos);
      hideAutocomplete();
      promptEl.focus();
    }

    function updateAutocomplete() {
      const info = currentTokenInfo();
      if (!info) { hideAutocomplete(); return; }
      if (info.token.startsWith("/")) {
        const items = slashSuggestions.filter((s) => s.value.startsWith(info.token.toLowerCase()));
        if (!items.length) { hideAutocomplete(); return; }
        showAutocomplete(items);
        return;
      }
      if (info.token.startsWith("@")) {
        const items = mentionSuggestions.filter((m) => m.value.startsWith(info.token.toLowerCase()) || info.token === "@");
        if (!items.length) { hideAutocomplete(); return; }
        showAutocomplete(items);
        return;
      }
      hideAutocomplete();
    }

    async function fileToAttachment(file) {
      const id = uid();
      const mime = file.type || "application/octet-stream";
      const base = { id, name: file.name, mimeType: mime, sizeBytes: file.size };
      if (mime.startsWith("image/")) {
        const b64 = await new Promise((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => {
            const s = String(r.result || "");
            const comma = s.indexOf(",");
            resolve(comma >= 0 ? s.slice(comma + 1) : s);
          };
          r.onerror = () => reject(r.error);
          r.readAsDataURL(file);
        });
        return { ...base, kind: "image", imageBase64: b64 };
      }
      if (mime.startsWith("text/") || file.name.match(/\.(md|txt|json|yaml|yml|ts|tsx|js|jsx|py|go|java|c|cpp|cs|rs|toml|ini|xml)$/i)) {
        const text = await file.text();
        return { ...base, kind: "text", textContent: text.slice(0, 40000) };
      }
      return { ...base, kind: "binary" };
    }

    fileInputEl.addEventListener("change", async () => {
      const files = Array.from(fileInputEl.files || []).slice(0, 6);
      for (const f of files) {
        try { draftAttachments.push(await fileToAttachment(f)); } catch {}
      }
      renderAttachments();
    });

    function sendMessage() {
      const text = promptEl.value.trim();
      if (!text) return;

      if (text === "/new") {
        const s = createSession();
        state.sessions.unshift(s);
        state.activeSessionId = s.id;
        activeAssistantTurnId = null;
        promptEl.value = "";
        render();
        persist();
        return;
      }

      if (text === "/clear") {
        const s = activeSession();
        if (s) {
          s.turns = [];
          s.updatedAt = Date.now();
          if (!s.title || s.title === "New Session") {
            s.title = "New Session";
          }
        }
        promptEl.value = "";
        render();
        persist();
        return;
      }

      ensureSession();
      const s = activeSession();
      if (!s) return;

      const priorHistory = s.turns.slice();
      if (!s.turns.length) s.title = deriveTitle(text);

      s.turns.push({ id: uid(), role: "user", content: text });
      const aid = uid();
      s.turns.push({ id: aid, role: "assistant", content: "" });
      s.updatedAt = Date.now();
      activeAssistantTurnId = aid;

      render();
      persist();
      setThinkingState(true);

      vscode.postMessage({
        type: "send",
        text,
        history: priorHistory,
        sessionId: s.id,
        contextMode: contextModeEl.value,
        attachments: draftAttachments,
        autoMemory: autoMemoryEl.checked
      });

      promptEl.value = "";
      draftAttachments = [];
      renderAttachments();
      hideAutocomplete();
      persist();
    }

    sendEl.addEventListener("click", sendMessage);
    stopEl.addEventListener("click", () => vscode.postMessage({ type: "stop" }));
    promptEl.addEventListener("input", () => { updateAutocomplete(); persist(); });
    promptEl.addEventListener("click", updateAutocomplete);

    promptEl.addEventListener("keydown", (e) => {
      if (autocompleteEl.style.display === "block" && acItems.length) {
        if (e.key === "ArrowDown") { e.preventDefault(); acIndex = (acIndex + 1) % acItems.length; refreshAutocompleteActive(); return; }
        if (e.key === "ArrowUp") { e.preventDefault(); acIndex = (acIndex - 1 + acItems.length) % acItems.length; refreshAutocompleteActive(); return; }
        if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); applyAutocomplete(acIndex); return; }
        if (e.key === "Escape") { e.preventDefault(); hideAutocomplete(); return; }
      }
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendMessage(); }
    });

    modelEl.addEventListener("change", () => vscode.postMessage({ type: "setModel", model: modelEl.value }));
    embeddingEl.addEventListener("change", () => vscode.postMessage({ type: "setEmbeddingModel", model: embeddingEl.value }));
    contextModeEl.addEventListener("change", () => persist());
    refreshModelsEl.addEventListener("click", () => vscode.postMessage({ type: "refreshModels" }));
    attachBtnEl.addEventListener("click", () => { fileInputEl.value = ""; fileInputEl.click(); });

    newSessionEl.addEventListener("click", () => {
      const s = createSession();
      state.sessions.unshift(s);
      state.activeSessionId = s.id;
      activeAssistantTurnId = null;
      render();
      persist();
    });

    window.addEventListener("message", (event) => {
      const message = event.data;
      switch (message.type) {
        case "state": {
          state.sessions = Array.isArray(message.state.sessions) ? message.state.sessions : state.sessions;
          state.activeSessionId = message.state.activeSessionId || state.activeSessionId;
          if (["model-only", "model-rag", "model-rag-memory"].includes(String(message.state.currentContextMode))) {
            contextModeEl.value = message.state.currentContextMode;
          }
          if (!draftHydrated) {
            promptEl.value = String(message.state.draftPrompt || "");
            draftHydrated = true;
          }
          modelEl.innerHTML = "";
          (message.state.models || []).forEach((m) => {
            const o = document.createElement("option");
            o.value = m.name;
            o.textContent = m.name;
            if (m.name === message.state.activeModel) o.selected = true;
            modelEl.appendChild(o);
          });

          embeddingEl.innerHTML = "";
          (message.state.embeddingModels || []).forEach((m) => {
            const o = document.createElement("option");
            o.value = m;
            o.textContent = m;
            if (m === message.state.embeddingModel) o.selected = true;
            embeddingEl.appendChild(o);
          });
          if (!embeddingEl.value && message.state.embeddingModel) {
            const o = document.createElement("option");
            o.value = message.state.embeddingModel;
            o.textContent = message.state.embeddingModel;
            o.selected = true;
            embeddingEl.appendChild(o);
          }
          autoMemoryEl.checked = Boolean(message.state.autoMemory);
          extVersionEl.textContent = message.state.extensionVersion ? ("v" + message.state.extensionVersion) : "";
          render();
          return;
        }
        case "busy":
          setThinkingState(Boolean(message.busy));
          return;
        case "assistantToken": {
          const s = activeSession();
          if (!s || !activeAssistantTurnId) return;
          const t = s.turns.find((x) => x.id === activeAssistantTurnId);
          if (!t) return;
          t.content += String(message.token ?? "");
          s.updatedAt = Date.now();
          queueStreamRender();
          persistDebounced();
          return;
        }
        case "assistantDone": {
          cancelPendingPersist();
          const s = activeSession();
          if (s && activeAssistantTurnId) {
            const t = s.turns.find((x) => x.id === activeAssistantTurnId);
            if (t) t.content = message.text;
            s.updatedAt = Date.now();
          }
          activeAssistantTurnId = null;
          setThinkingState(false);
          render();
          persist();
          return;
        }
        case "error": {
          cancelPendingPersist();
          const s = activeSession();
          if (s && activeAssistantTurnId) {
            const t = s.turns.find((x) => x.id === activeAssistantTurnId);
            if (t) t.content = "Error: " + message.message;
            s.updatedAt = Date.now();
          }
          activeAssistantTurnId = null;
          setThinkingState(false);
          render();
          persist();
          return;
        }
      }
    });

    ensureSession();
    render();
    setThinkingState(false);
    vscode.postMessage({ type: "ready" });
  </script>
</body>
</html>`;
  }
}
