import * as fs from "fs/promises";
import * as path from "path";
import * as vscode from "vscode";
import { Logger } from "../logging";
import { applyPatchToText, isNewFilePatch, normalizePatchPath, parseUnifiedDiff } from "./unifiedDiff";

interface PreparedPatch {
  targetPath: string;
  relativePath: string;
  original: string;
  patched: string;
  isNew: boolean;
}

export interface AppliedPatchInfo {
  undoId: string;
  files: string[];
}

function inside(root: string, candidate: string): boolean {
  const rel = path.relative(root, candidate);
  return !rel.startsWith("..") && !path.isAbsolute(rel);
}

export class PatchService {
  private readonly appliedHistory = new Map<string, PreparedPatch[]>();
  private historyLoaded = false;

  constructor(private readonly context: vscode.ExtensionContext, private readonly logger: Logger) {}

  async previewAndApply(diffText: string): Promise<void> {
    const ws = vscode.workspace.workspaceFolders?.[0];
    if (!ws) throw new Error("Open workspace folder first.");
    const root = ws.uri.fsPath;
    const patches = await this.preparePatches(diffText, root);

    if (!patches.length) throw new Error("Patch could not be prepared.");
    await this.openPreview(patches, root);

    const choice = await vscode.window.showInformationMessage(`Apply patch to ${patches.length} file(s)?`, "Apply", "Cancel");
    if (choice !== "Apply") return;
    await this.applyPreparedPatches(patches);
  }

  async applyAndTrack(diffText: string): Promise<AppliedPatchInfo> {
    const ws = vscode.workspace.workspaceFolders?.[0];
    if (!ws) throw new Error("Open workspace folder first.");
    await this.loadHistory();
    const patches = await this.preparePatches(diffText, ws.uri.fsPath);
    if (!patches.length) throw new Error("Patch could not be prepared. The model output may not be a valid unified diff for current file contents.");
    await this.applyPreparedPatches(patches);
    const undoId = Date.now().toString(36);
    this.appliedHistory.set(undoId, patches);
    await this.saveHistory();
    return {
      undoId,
      files: patches.map((p) => p.relativePath)
    };
  }

  async undo(undoId: string): Promise<string[]> {
    await this.loadHistory();
    const patches = this.appliedHistory.get(undoId);
    if (!patches?.length) {
      throw new Error("No tracked edit found to undo.");
    }

    const edit = new vscode.WorkspaceEdit();
    for (const p of patches) {
      const uri = vscode.Uri.file(p.targetPath);
      if (p.isNew) {
        try {
          await fs.access(p.targetPath);
          edit.deleteFile(uri, { ignoreIfNotExists: true });
        } catch {
          // already removed
        }
        continue;
      }
      let doc: vscode.TextDocument | undefined;
      try { doc = await vscode.workspace.openTextDocument(uri); } catch { doc = undefined; }
      if (doc) {
        const range = new vscode.Range(doc.positionAt(0), doc.positionAt(doc.getText().length));
        edit.replace(uri, range, p.original);
      } else {
        edit.createFile(uri, { ignoreIfExists: true });
        edit.insert(uri, new vscode.Position(0, 0), p.original);
      }
    }
    const ok = await vscode.workspace.applyEdit(edit);
    if (!ok) throw new Error("Undo workspace edit rejected.");
    this.appliedHistory.delete(undoId);
    await this.saveHistory();
    return patches.map((p) => p.relativePath);
  }

  async discard(undoId: string): Promise<void> {
    if (!undoId) return;
    await this.loadHistory();
    if (!this.appliedHistory.has(undoId)) return;
    this.appliedHistory.delete(undoId);
    await this.saveHistory();
  }

  async openAppliedDiffs(undoId: string, maxFiles = 8): Promise<void> {
    if (!undoId) return;
    await this.loadHistory();
    const patches = this.appliedHistory.get(undoId);
    if (!patches?.length) {
      throw new Error("No tracked edit found to review.");
    }

    const base = path.join(this.context.globalStorageUri.fsPath, "patch-review", undoId);
    await fs.mkdir(base, { recursive: true });
    for (const p of patches.slice(0, Math.max(1, maxFiles))) {
      const safeName = p.relativePath.replace(/[\\/]/g, "__");
      const beforePath = path.join(base, `${safeName}.before`);
      const afterPath = path.join(base, `${safeName}.after`);
      await fs.writeFile(beforePath, p.original ?? "", "utf8");
      await fs.writeFile(afterPath, p.patched ?? "", "utf8");
      await vscode.commands.executeCommand(
        "vscode.diff",
        vscode.Uri.file(beforePath),
        vscode.Uri.file(afterPath),
        `Edit Review: ${p.relativePath}`
      );
    }
  }

  private async preparePatches(diffText: string, root: string): Promise<PreparedPatch[]> {
    const parsed = parseUnifiedDiff(diffText);
    if (!parsed.length) throw new Error("No valid diff blocks found.");
    const patches: PreparedPatch[] = [];
    for (const p of parsed) {
      const relative = normalizePatchPath(p.newFileName || p.oldFileName);
      if (!relative) continue;
      const target = path.resolve(root, relative);
      if (!inside(root, target)) throw new Error(`Patch path outside workspace: ${relative}`);
      const isNew = isNewFilePatch(p);
      const original = isNew ? "" : await fs.readFile(target, "utf8").catch(() => "");
      const patched = applyPatchToText(original, p);
      if (patched === undefined) {
        this.logger.warn(`Patch failed for ${relative}`);
        continue;
      }
      patches.push({ targetPath: target, relativePath: relative, original, patched, isNew });
    }
    return patches;
  }

  private historyFile(): string {
    return path.join(this.context.globalStorageUri.fsPath, "patch-history.json");
  }

  private async loadHistory(): Promise<void> {
    if (this.historyLoaded) return;
    this.historyLoaded = true;
    try {
      await fs.mkdir(this.context.globalStorageUri.fsPath, { recursive: true });
      const raw = await fs.readFile(this.historyFile(), "utf8");
      const data = JSON.parse(raw) as { entries?: Array<{ undoId: string; patches: PreparedPatch[] }> };
      for (const entry of data.entries ?? []) {
        if (!entry?.undoId || !Array.isArray(entry.patches)) continue;
        const cleaned = entry.patches
          .filter((p) => p && typeof p.relativePath === "string" && typeof p.targetPath === "string")
          .map((p) => ({
            targetPath: String(p.targetPath),
            relativePath: String(p.relativePath),
            original: String(p.original ?? ""),
            patched: String(p.patched ?? ""),
            isNew: Boolean(p.isNew)
          }));
        if (cleaned.length) {
          this.appliedHistory.set(String(entry.undoId), cleaned);
        }
      }
    } catch {
      // no history yet
    }
  }

  private async saveHistory(): Promise<void> {
    await fs.mkdir(this.context.globalStorageUri.fsPath, { recursive: true });
    const maxEntries = 40;
    const entries = Array.from(this.appliedHistory.entries())
      .slice(-maxEntries)
      .map(([undoId, patches]) => ({ undoId, patches }));
    await fs.writeFile(this.historyFile(), JSON.stringify({ entries }, null, 2), "utf8");
  }

  private async applyPreparedPatches(patches: PreparedPatch[]): Promise<void> {
    const edit = new vscode.WorkspaceEdit();
    for (const p of patches) {
      const uri = vscode.Uri.file(p.targetPath);
      if (p.isNew) edit.createFile(uri, { ignoreIfExists: true });
      let doc: vscode.TextDocument | undefined;
      try { doc = await vscode.workspace.openTextDocument(uri); } catch { doc = undefined; }
      if (doc) {
        const range = new vscode.Range(doc.positionAt(0), doc.positionAt(doc.getText().length));
        edit.replace(uri, range, p.patched);
      } else {
        edit.insert(uri, new vscode.Position(0, 0), p.patched);
      }
    }

    const ok = await vscode.workspace.applyEdit(edit);
    if (!ok) throw new Error("Workspace edit rejected.");
  }

  private async openPreview(prepared: PreparedPatch[], workspaceRoot: string): Promise<void> {
    const base = path.join(this.context.globalStorageUri.fsPath, "patch-preview");
    await fs.mkdir(base, { recursive: true });

    for (const p of prepared.slice(0, 4)) {
      const right = path.join(base, p.relativePath.replace(/[\\/]/g, "__"));
      await fs.mkdir(path.dirname(right), { recursive: true });
      await fs.writeFile(right, p.patched, "utf8");

      const leftUri = p.isNew
        ? vscode.Uri.file(path.join(base, `__empty__${p.relativePath.replace(/[\\/]/g, "_")}`))
        : vscode.Uri.file(path.join(workspaceRoot, p.relativePath));
      if (p.isNew) await fs.writeFile(leftUri.fsPath, "", "utf8");
      await vscode.commands.executeCommand("vscode.diff", leftUri, vscode.Uri.file(right), `Patch Preview: ${p.relativePath}`);
    }
  }
}
