import { execFile } from "child_process";
import * as fs from "fs/promises";
import * as path from "path";
import { promisify } from "util";
import * as vscode from "vscode";
import { Logger } from "../logging";
import { OllamaClient } from "../ollama/client";
import { ChatSession } from "../types";
import { sanitizeSessions } from "./sessionStore";
import { DECISIONS_TEMPLATE, GLOSSARY_TEMPLATE, MEMORY_TEMPLATE, TASKS_TEMPLATE } from "./templates";

const execFileAsync = promisify(execFile);
const PROJECT_DIR_NAME = ".codecontinuum-ai";
const LEGACY_PROJECT_DIR_NAME = ".project-ai";

export class MemoryManager {
  constructor(private readonly logger: Logger) {}

  workspaceRoot(): string {
    const ws = vscode.workspace.workspaceFolders?.[0];
    if (!ws) throw new Error("Open a workspace folder first.");
    return ws.uri.fsPath;
  }

  projectDir(): string {
    return path.join(this.workspaceRoot(), PROJECT_DIR_NAME);
  }

  legacyProjectDir(): string {
    return path.join(this.workspaceRoot(), LEGACY_PROJECT_DIR_NAME);
  }

  ragDir(): string {
    return path.join(this.projectDir(), "rag");
  }

  memoryPath(): string { return path.join(this.projectDir(), "memory.md"); }
  decisionsPath(): string { return path.join(this.projectDir(), "decisions.md"); }
  tasksPath(): string { return path.join(this.projectDir(), "tasks.md"); }
  glossaryPath(): string { return path.join(this.projectDir(), "glossary.md"); }
  interactionsPath(): string { return path.join(this.projectDir(), "interactions.jsonl"); }
  chatHistoryPath(): string { return path.join(this.projectDir(), "chat-history.json"); }

  async initializeProjectMemory(): Promise<void> {
    await this.migrateLegacyProjectDir();
    await fs.mkdir(this.projectDir(), { recursive: true });
    await fs.mkdir(this.ragDir(), { recursive: true });
    await this.ensureFile(this.memoryPath(), MEMORY_TEMPLATE);
    await this.ensureFile(this.decisionsPath(), DECISIONS_TEMPLATE);
    await this.ensureFile(this.tasksPath(), TASKS_TEMPLATE);
    await this.ensureFile(this.glossaryPath(), GLOSSARY_TEMPLATE);
    await this.ensureFile(this.interactionsPath(), "");
    await this.ensureFile(this.chatHistoryPath(), "[]");
  }

  async openProjectMemory(): Promise<void> {
    await this.initializeProjectMemory();
    await vscode.window.showTextDocument(vscode.Uri.file(this.memoryPath()));
  }

  async readMemory(maxChars = 12000): Promise<string> {
    await this.initializeProjectMemory();
    const text = await fs.readFile(this.memoryPath(), "utf8");
    return text.length <= maxChars ? text : text.slice(text.length - maxChars);
  }

  async saveSessions(sessions: ChatSession[]): Promise<void> {
    await this.initializeProjectMemory();
    const safe = sanitizeSessions(sessions, 50, 200);
    await fs.writeFile(this.chatHistoryPath(), JSON.stringify(safe), "utf8");
  }

  async loadSessions(): Promise<ChatSession[]> {
    await this.initializeProjectMemory();
    try {
      const raw = await fs.readFile(this.chatHistoryPath(), "utf8");
      return sanitizeSessions(JSON.parse(raw), 50, 200);
    } catch {
      return [];
    }
  }

  async logInteraction(user: string, assistant: string, sessionId?: string): Promise<void> {
    await this.initializeProjectMemory();
    await fs.appendFile(
      this.interactionsPath(),
      `${JSON.stringify({ at: new Date().toISOString(), sessionId, user, assistant })}\n`,
      "utf8"
    );
  }

  async deleteSessionMemories(sessionIds: string[]): Promise<void> {
    await this.initializeProjectMemory();
    const ids = new Set(sessionIds.filter(Boolean));
    if (!ids.size) return;

    // Drop interactions linked to deleted sessions.
    try {
      const raw = await fs.readFile(this.interactionsPath(), "utf8");
      const kept = raw
        .split(/\r?\n/)
        .filter(Boolean)
        .filter((line) => {
          try {
            const obj = JSON.parse(line) as { sessionId?: string };
            return !obj.sessionId || !ids.has(obj.sessionId);
          } catch {
            return true;
          }
        });
      await fs.writeFile(this.interactionsPath(), kept.join("\n") + (kept.length ? "\n" : ""), "utf8");
    } catch (error) {
      this.logger.warn(`Failed to prune session interactions: ${String(error)}`);
    }

    // Ensure chat history file does not retain deleted sessions.
    try {
      const sessions = await this.loadSessions();
      const filtered = sessions.filter((s) => !ids.has(s.id));
      await fs.writeFile(this.chatHistoryPath(), JSON.stringify(filtered), "utf8");
    } catch (error) {
      this.logger.warn(`Failed to prune session chat history: ${String(error)}`);
    }
  }

  async gitDiffSnippet(maxChars = 7000): Promise<string> {
    try {
      const { stdout } = await execFileAsync("git", ["diff", "--", "."], { cwd: this.workspaceRoot(), windowsHide: true, maxBuffer: 1024 * 1024 * 8 });
      if (!stdout.trim()) return "";
      return stdout.length > maxChars ? stdout.slice(0, maxChars) : stdout;
    } catch {
      return "";
    }
  }

  async updateMemoryNow(client: OllamaClient, model: string, retrievedContext: string): Promise<void> {
    await this.initializeProjectMemory();
    const [memory, interactionsRaw, gitDiff] = await Promise.all([
      this.readMemory(14000),
      fs.readFile(this.interactionsPath(), "utf8").catch(() => ""),
      this.gitDiffSnippet(9000)
    ]);

    const recent = interactionsRaw.split(/\r?\n/).filter(Boolean).slice(-12).join("\n");
    const prompt = [
      "Update project memory in markdown with these exact sections:",
      "## Goal",
      "## Current State",
      "## Decisions",
      "## Open Questions",
      "## Next Actions",
      "",
      "Current memory:",
      memory,
      "",
      "Recent interactions:",
      recent || "(none)",
      "",
      "Git diff:",
      gitDiff || "(none)",
      "",
      "Retrieved context:",
      retrievedContext || "(none)"
    ].join("\n");

    try {
      const updated = await client.generate(model, prompt, { num_ctx: 4096 });
      const compacted = this.compact(updated || memory);
      await fs.writeFile(this.memoryPath(), compacted, "utf8");
      await this.syncCompanionFiles(compacted);
    } catch (error) {
      this.logger.warn(`Memory update model call failed: ${String(error)}`);
    }
  }

  private compact(input: string): string {
    const lines = input.split(/\r?\n/);
    if (lines.length <= 800) return input;
    const kept = lines.slice(-520).join("\n");
    return ["# Project Memory", "", "## Archived Summary", "- Older context compacted.", "", "## Current Snapshot", kept].join("\n");
  }

  private async ensureFile(filePath: string, content: string): Promise<void> {
    try { await fs.access(filePath); } catch { await fs.writeFile(filePath, content, "utf8"); }
  }

  private async pathExists(candidate: string): Promise<boolean> {
    try {
      await fs.access(candidate);
      return true;
    } catch {
      return false;
    }
  }

  private async migrateLegacyProjectDir(): Promise<void> {
    const legacy = this.legacyProjectDir();
    const current = this.projectDir();
    const legacyExists = await this.pathExists(legacy);
    if (!legacyExists) return;

    const currentExists = await this.pathExists(current);
    if (!currentExists) {
      try {
        await fs.rename(legacy, current);
        return;
      } catch (error) {
        this.logger.warn(`Legacy memory rename failed, using copy fallback: ${String(error)}`);
      }
    }

    await this.copyMissingFiles(legacy, current);
    try {
      await fs.rm(legacy, { recursive: true, force: true });
    } catch (error) {
      this.logger.warn(`Failed to remove legacy memory directory: ${String(error)}`);
    }
  }

  private async copyMissingFiles(sourceDir: string, targetDir: string): Promise<void> {
    await fs.mkdir(targetDir, { recursive: true });
    const entries = await fs.readdir(sourceDir, { withFileTypes: true });
    for (const entry of entries) {
      const src = path.join(sourceDir, entry.name);
      const dst = path.join(targetDir, entry.name);
      if (entry.isDirectory()) {
        await this.copyMissingFiles(src, dst);
        continue;
      }
      if (await this.pathExists(dst)) continue;
      await fs.copyFile(src, dst);
    }
  }

  private extractSection(markdown: string, title: string): string[] {
    const lines = markdown.replace(/\r/g, "").split("\n");
    const startIdx = lines.findIndex((line) =>
      line.trim().toLowerCase() === `## ${title.toLowerCase()}`,
    );
    if (startIdx < 0) return [];
    const out: string[] = [];
    for (let i = startIdx + 1; i < lines.length; i += 1) {
      const line = lines[i];
      if (/^##\s+/.test(line.trim())) break;
      out.push(line);
    }
    return out.map((line) => line.trim()).filter(Boolean);
  }

  private normalizeBullets(lines: string[]): string[] {
    return lines.map((line) => {
      if (/^[-*]\s+/.test(line)) return line.replace(/^\*\s+/, "- ");
      if (/^\d+\.\s+/.test(line)) return `- ${line.replace(/^\d+\.\s+/, "")}`;
      return `- ${line}`;
    });
  }

  private normalizeTasks(lines: string[]): string[] {
    return lines.map((line) => {
      const body = line
        .replace(/^[-*]\s+\[[ xX]\]\s+/, "")
        .replace(/^[-*]\s+/, "")
        .replace(/^\d+\.\s+/, "")
        .trim();
      return body ? `- [ ] ${body}` : "";
    }).filter(Boolean);
  }

  private extractGlossary(lines: string[]): string[] {
    const out: string[] = [];
    for (const line of lines) {
      if (/^[-*]\s+[^:]+:\s+.+/.test(line)) {
        out.push(line.replace(/^\*\s+/, "- "));
      }
    }
    return out;
  }

  private async syncCompanionFiles(memoryMarkdown: string): Promise<void> {
    const decisions = this.normalizeBullets(
      this.extractSection(memoryMarkdown, "Decisions"),
    );
    if (decisions.length) {
      await fs.writeFile(
        this.decisionsPath(),
        ["# Decisions", "", ...decisions, ""].join("\n"),
        "utf8",
      );
    }

    const tasks = this.normalizeTasks(
      this.extractSection(memoryMarkdown, "Next Actions"),
    );
    if (tasks.length) {
      await fs.writeFile(
        this.tasksPath(),
        ["# Tasks", "", "## Next", ...tasks, ""].join("\n"),
        "utf8",
      );
    }

    const glossary = this.extractGlossary(
      this.extractSection(memoryMarkdown, "Current State")
        .concat(this.extractSection(memoryMarkdown, "Open Questions")),
    );
    if (glossary.length) {
      await fs.writeFile(
        this.glossaryPath(),
        ["# Glossary", "", ...glossary, ""].join("\n"),
        "utf8",
      );
    }
  }
}
