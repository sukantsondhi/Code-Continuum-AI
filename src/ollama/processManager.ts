import { execFile, spawn } from "child_process";
import { promisify } from "util";
import * as vscode from "vscode";
import { getSettings } from "../config";
import { Logger } from "../logging";
import { findOllamaExecutable } from "./cli";
import { OllamaClient } from "./client";

const execFileAsync = promisify(execFile);
const PID_KEY = "codeContinuumAI.ollamaServePid";

async function waitFor(
  fn: () => Promise<boolean>,
  timeoutMs: number,
): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, 450));
  }
  return false;
}

export class OllamaProcessManager implements vscode.Disposable {
  readonly statusBar: vscode.StatusBarItem;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly client: OllamaClient,
    private readonly logger: Logger,
  ) {
    this.statusBar = vscode.window.createStatusBarItem(
      vscode.StatusBarAlignment.Left,
      100,
    );
    this.statusBar.command = "codeContinuumAI.checkOllamaStatus";
    this.statusBar.show();
  }

  async start(): Promise<void> {
    if (getSettings().safeMode) throw new Error("Safe mode enabled.");
    const s = getSettings();
    this.client.refreshFromSettings(s.ollamaHost, s.ollamaPort);
    if (await this.client.isRunning()) {
      await this.refreshStatusBar();
      return;
    }

    const exe = await findOllamaExecutable();
    if (!exe) throw new Error("Ollama executable not found.");

    const proc = spawn(exe, ["serve"], {
      detached: true,
      windowsHide: true,
      stdio: "ignore",
    });
    proc.unref();
    await this.context.globalState.update(PID_KEY, proc.pid);
    this.logger.info(`Started ollama serve (pid=${proc.pid})`);

    if (!(await waitFor(() => this.client.isRunning(), 15000))) {
      throw new Error("Ollama did not become reachable.");
    }
    await this.refreshStatusBar();
  }

  async stop(): Promise<void> {
    if (getSettings().safeMode) throw new Error("Safe mode enabled.");
    const pid = this.context.globalState.get<number>(PID_KEY);
    if (pid) {
      try {
        await execFileAsync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], {
          windowsHide: true,
        });
      } catch {}
    }
    try {
      await execFileAsync("taskkill.exe", ["/IM", "ollama.exe", "/T", "/F"], {
        windowsHide: true,
      });
    } catch {}
    await this.context.globalState.update(PID_KEY, undefined);
    await this.refreshStatusBar();
  }

  async status(): Promise<{ running: boolean; activeModel: string }> {
    return {
      running: await this.client.isRunning(),
      activeModel: getSettings().activeModel,
    };
  }

  async refreshStatusBar(): Promise<void> {
    const st = await this.status();
    this.statusBar.text = st.running
      ? `$(server-process) Ollama: Running (model: ${st.activeModel})`
      : "$(circle-slash) Ollama: Stopped";
  }

  dispose(): void {
    this.statusBar.dispose();
  }
}

