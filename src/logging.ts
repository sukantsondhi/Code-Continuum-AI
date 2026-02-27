import * as vscode from "vscode";

export class Logger implements vscode.Disposable {
  private readonly output = vscode.window.createOutputChannel("CodeContinuum AI");

  info(msg: string): void {
    this.output.appendLine(`[INFO] ${msg}`);
  }

  warn(msg: string): void {
    this.output.appendLine(`[WARN] ${msg}`);
  }

  error(msg: string, error?: unknown): void {
    const extra = error instanceof Error ? `\n${error.message}\n${error.stack ?? ""}` : "";
    this.output.appendLine(`[ERROR] ${msg}${extra}`);
  }

  dispose(): void {
    this.output.dispose();
  }
}

