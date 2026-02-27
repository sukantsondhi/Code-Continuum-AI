import * as vscode from "vscode";
import { DeviceProfile, RecommendedModel } from "../types";

interface DeviceViewState {
  profile?: DeviceProfile;
  recommendedContext: number;
  recommendations: RecommendedModel[];
}

export interface DeviceViewHandlers {
  getState(): Promise<DeviceViewState>;
  onRefresh(): Promise<void>;
}

export class DeviceViewProvider implements vscode.WebviewViewProvider {
  static readonly viewType = "codeContinuumAI.deviceView";
  private view?: vscode.WebviewView;

  constructor(private readonly extensionUri: vscode.Uri, private readonly handlers: DeviceViewHandlers) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = { enableScripts: true, localResourceRoots: [this.extensionUri] };
    view.webview.html = this.getHtml();
    view.webview.onDidReceiveMessage((m) => { void this.handle(m); });
  }

  async refresh(): Promise<void> {
    const state = await this.handlers.getState();
    this.view?.webview.postMessage({ type: "state", state });
  }

  private async handle(msg: any): Promise<void> {
    const t = String(msg?.type ?? "");
    if (t === "ready" || t === "refresh") {
      await this.handlers.onRefresh();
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
body{font-family:Segoe UI,sans-serif;margin:0;padding:16px;color:var(--vscode-editor-foreground);background:var(--vscode-sideBar-background)}
.card{border:1px solid var(--vscode-panel-border);border-radius:12px;padding:14px;background:var(--vscode-editor-background);margin-bottom:12px}
.title{font-weight:700;margin-bottom:10px}.meta{font-size:12px;opacity:.86;line-height:1.45}
button{font:inherit;border-radius:6px;border:none;background:var(--vscode-button-background);color:var(--vscode-button-foreground);padding:6px 12px;cursor:pointer;margin-bottom:10px}
ul{margin:8px 0 0 18px;padding:0}
</style></head><body>
<div class="card"><div class="title">Device Profile</div><button id="refresh">Refresh</button><div id="device"></div></div>
<div class="card"><div class="title">Recommendations</div><div id="reco"></div></div>
<script nonce="${nonce}">
const vscode = acquireVsCodeApi();
const device = document.getElementById('device');
const reco = document.getElementById('reco');
document.getElementById('refresh').onclick = () => vscode.postMessage({type:'refresh'});
window.addEventListener('message', (event) => {
  const msg = event.data;
  if(msg.type !== 'state') return;
  const s = msg.state;
  if(!s.profile){device.innerHTML='<div class="meta">No profile detected.</div>';} else {
    const ram = (s.profile.totalRamBytes/(1024**3)).toFixed(1);
    const gpus = (s.profile.gpus||[]).map((g)=>'<li>'+g.name+' ('+(g.vramBytes/(1024**3)).toFixed(1)+' GB)</li>').join('');
    device.innerHTML = '<div class="meta"><strong>CPU:</strong> '+s.profile.cpuModel+'</div><div class="meta"><strong>RAM:</strong> '+ram+' GB</div><div class="meta"><strong>GPUs:</strong><ul>'+gpus+'</ul></div><div class="meta"><strong>Recommended context:</strong> '+s.recommendedContext+'</div>';
  }
  reco.innerHTML = '';
  (s.recommendations||[]).forEach((r)=>{const n=document.createElement('div'); n.className='meta'; n.style.marginBottom='6px'; n.textContent=r.model.displayName+' ('+r.model.name+')'+(r.warning?' - '+r.warning:''); reco.appendChild(n);});
});
vscode.postMessage({type:'ready'});
</script></body></html>`;
  }
}
