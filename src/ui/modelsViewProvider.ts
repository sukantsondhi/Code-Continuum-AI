import * as vscode from "vscode";
import { RecommendedModel } from "../types";

interface ModelViewState {
  activeModel: string;
  installedModels: string[];
  recommendedModels: RecommendedModel[];
}

export interface ModelsViewHandlers {
  getState(): Promise<ModelViewState>;
  onSetActive(model: string): Promise<void>;
  onPull(model: string): Promise<void>;
  onRemove(model: string): Promise<void>;
  onRefresh(): Promise<void>;
}

export class ModelsViewProvider implements vscode.WebviewViewProvider {
  static readonly viewType = "codeContinuumAI.modelsView";
  private view?: vscode.WebviewView;

  constructor(private readonly extensionUri: vscode.Uri, private readonly handlers: ModelsViewHandlers) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = { enableScripts: true, localResourceRoots: [this.extensionUri] };
    view.webview.html = this.getHtml();
    view.webview.onDidReceiveMessage((msg) => { void this.handle(msg); });
  }

  async refresh(): Promise<void> {
    const state = await this.handlers.getState();
    this.view?.webview.postMessage({ type: "state", state });
  }

  private async handle(message: any): Promise<void> {
    const t = String(message?.type ?? "");
    if (t === "ready" || t === "refresh") {
      await this.handlers.onRefresh();
      await this.refresh();
      return;
    }
    if (t === "setActive") {
      await this.handlers.onSetActive(String(message.model ?? ""));
      await this.refresh();
      return;
    }
    if (t === "pull" || t === "manualPull") {
      await this.handlers.onPull(String(message.model ?? ""));
      await this.refresh();
      return;
    }
    if (t === "remove") {
      await this.handlers.onRemove(String(message.model ?? ""));
      await this.refresh();
    }
  }

  private getHtml(): string {
    const nonce = String(Date.now());
    return `<!DOCTYPE html>
<html><head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';" />
<style>
body{font-family:Segoe UI,sans-serif;margin:0;padding:14px;color:var(--vscode-editor-foreground);background:var(--vscode-sideBar-background)}
.top{display:flex;gap:8px;align-items:center;margin-bottom:12px}
input,button{font:inherit;border-radius:6px;border:1px solid var(--vscode-dropdown-border)}
input{flex:1;padding:6px;background:var(--vscode-input-background);color:var(--vscode-input-foreground)}
button{background:var(--vscode-button-background);color:var(--vscode-button-foreground);border:none;padding:5px 10px;cursor:pointer}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.col-title{font-size:12px;font-weight:700;letter-spacing:.3px;text-transform:uppercase;opacity:.9;margin-bottom:6px}
.item{border:1px solid var(--vscode-panel-border);border-radius:8px;padding:8px;margin-bottom:8px;background:var(--vscode-editor-background)}
.meta{font-size:12px;opacity:.85}.warn{color:var(--vscode-editorWarning-foreground)}
.actions{display:flex;gap:6px;margin-top:6px;flex-wrap:wrap}
</style></head><body>
<div class="top">
  <input id="manualName" placeholder="Manual pull (e.g. qwen2.5-coder:7b)" />
  <button id="manualPull">Pull</button>
  <button id="refresh">Refresh</button>
</div>
<div class="grid">
  <div>
    <div class="col-title">Suggested Models</div>
    <div id="suggested"></div>
  </div>
  <div>
    <div class="col-title">Available Models</div>
    <div id="available"></div>
  </div>
</div>
<script nonce="${nonce}">
const vscode = acquireVsCodeApi();
const suggested = document.getElementById('suggested');
const available = document.getElementById('available');
document.getElementById('refresh').onclick = () => vscode.postMessage({type:'refresh'});
document.getElementById('manualPull').onclick = () => { const m = document.getElementById('manualName').value.trim(); if(m) vscode.postMessage({type:'manualPull', model:m}); };
window.addEventListener('message', (event) => {
  const msg = event.data;
  if(msg.type !== 'state') return;
  const s = msg.state;

  available.innerHTML = '';
  (s.installedModels || []).forEach((m) => {
    const n = document.createElement('div'); n.className = 'item';
    n.innerHTML = '<div><strong>'+m+'</strong>'+(m===s.activeModel?' (active)':'')+'</div>';
    const actions = document.createElement('div'); actions.className = 'actions';
    const set = document.createElement('button'); set.textContent = 'Set Active'; set.onclick = () => vscode.postMessage({type:'setActive', model:m});
    const rm = document.createElement('button'); rm.textContent = 'Remove'; rm.onclick = () => vscode.postMessage({type:'remove', model:m});
    actions.appendChild(set); actions.appendChild(rm); n.appendChild(actions); available.appendChild(n);
  });

  suggested.innerHTML = '';
  (s.recommendedModels || []).forEach((r) => {
    const n = document.createElement('div'); n.className = 'item';
    n.innerHTML = '<div><strong>'+r.model.displayName+'</strong></div><div class="meta">'+r.model.name+' | ~'+r.model.approxVramGbQ4+' GB Q4</div><div class="meta">'+(r.model.strengths||[]).join(', ')+'</div>' + (r.warning?'<div class="meta warn">'+r.warning+'</div>':'');
    const actions = document.createElement('div'); actions.className = 'actions';
    const p = document.createElement('button'); p.textContent='Pull'; p.onclick = () => vscode.postMessage({type:'pull', model:r.model.name});
    actions.appendChild(p); n.appendChild(actions); suggested.appendChild(n);
  });
});
vscode.postMessage({type:'ready'});
</script></body></html>`;
  }
}
