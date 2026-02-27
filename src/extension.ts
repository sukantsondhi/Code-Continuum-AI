import * as fs from "fs/promises";
import * as path from "path";
import * as vscode from "vscode";
import { getSettings, updateSetting } from "./config";
import { detectDeviceProfile } from "./device/profile";
import {
  recommendContextWindow,
  recommendModels,
} from "./device/recommendation";
import { PatchService } from "./diff/patchService";
import { Logger } from "./logging";
import { MemoryManager } from "./memory/manager";
import { OllamaClient } from "./ollama/client";
import { OllamaInstaller } from "./ollama/installer";
import { OllamaProcessManager } from "./ollama/processManager";
import { RagService } from "./rag/indexer";
import { ChatViewProvider } from "./ui/chatViewProvider";
import { DeviceViewProvider } from "./ui/deviceViewProvider";
import { ModelsViewProvider } from "./ui/modelsViewProvider";
import {
  ChatSession,
  ContextMode,
  DeviceProfile,
  OllamaModel,
  RecommendedModel,
} from "./types";
import { AssistantService } from "./workflows/assistant";

const DEVICE_PROFILE_KEY = "codeContinuumAI.deviceProfile";
const CHAT_CONTEXT_MODE_KEY = "codeContinuumAI.chatContextMode";
const CHAT_DRAFT_PROMPT_KEY = "codeContinuumAI.chatDraftPrompt";
const CHAT_ACTIVE_SESSION_KEY = "codeContinuumAI.chatActiveSessionId";

interface ExtensionState {
  deviceProfile?: DeviceProfile;
  installedModels: OllamaModel[];
  sessions: ChatSession[];
  activeSessionId?: string;
  currentContextMode: ContextMode;
  draftPrompt: string;
}

const EMBEDDING_MODEL_HINTS = [
  "nomic-embed-text",
  "mxbai-embed-large",
  "all-minilm",
  "bge-m3",
  "snowflake-arctic-embed2",
  "granite-embedding:30m",
];

function isEmbeddingModelName(name: string): boolean {
  return /(embed|embedding|nomic-embed|mxbai|minilm|bge|e5|gte|snowflake|arctic)/i.test(
    name,
  );
}

function availableEmbeddingModels(
  installed: OllamaModel[],
  activeEmbedding: string,
): string[] {
  const set = new Set<string>();
  for (const hint of EMBEDDING_MODEL_HINTS) set.add(hint);
  for (const model of installed) {
    if (model?.name && isEmbeddingModelName(model.name)) set.add(model.name);
  }
  if (activeEmbedding) set.add(activeEmbedding);
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

function formatGb(bytes: number): string {
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

function workspaceFolder(): vscode.WorkspaceFolder {
  const ws = vscode.workspace.workspaceFolders?.[0];
  if (!ws) throw new Error("Open a workspace folder first.");
  return ws;
}

async function showMarkdown(title: string, body: string): Promise<void> {
  const doc = await vscode.workspace.openTextDocument({
    language: "markdown",
    content: `# ${title}\n\n${body}`,
  });
  await vscode.window.showTextDocument(doc, { preview: false });
}

async function getPatchInput(): Promise<string> {
  const editor = vscode.window.activeTextEditor;
  if (editor) {
    const selected = editor.document.getText(editor.selection);
    if (selected.includes("diff --git") || selected.includes("--- "))
      return selected;
  }
  const clip = await vscode.env.clipboard.readText();
  if (clip.includes("diff --git") || clip.includes("--- ")) return clip;
  throw new Error("No unified diff in selection or clipboard.");
}

function getSession(
  state: ExtensionState,
  id?: string,
): ChatSession | undefined {
  if (!id) return undefined;
  return state.sessions.find((s) => s.id === id);
}

function maybeExtractDiff(text: string): string | undefined {
  if (
    text.includes("diff --git") ||
    (text.includes("--- ") && text.includes("+++ "))
  ) {
    return text;
  }
  return undefined;
}

function guessLanguageTagFromPath(filePath?: string): string {
  const ext = path.extname(filePath ?? "").toLowerCase();
  if (ext === ".ts" || ext === ".tsx") return "ts";
  if (ext === ".js" || ext === ".jsx") return "js";
  if (ext === ".py") return "python";
  if (ext === ".go") return "go";
  if (ext === ".java") return "java";
  if (ext === ".cs") return "csharp";
  if (ext === ".json") return "json";
  if (ext === ".md") return "markdown";
  if (ext === ".yaml" || ext === ".yml") return "yaml";
  return "text";
}

function looksLikeStandaloneCode(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length < 16) return false;
  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (!lines.length) return false;

  const patterns = [
    /^(import|from|export|const|let|var|function|class|interface|type)\b/,
    /^(def|class|return|if|elif|else|for|while|try|except)\b/,
    /^(public|private|protected|package|namespace|using)\b/,
    /^#include\b/,
    /=>/,
    /[{};=]/,
  ];

  let score = 0;
  for (const line of lines.slice(0, 25)) {
    if (patterns.some((pattern) => pattern.test(line))) {
      score += 1;
    }
  }
  if (lines.length === 1) {
    const single = lines[0];
    const denseCodeHits = (
      single.match(
        /\b(import|from|def|class|return|function|const|let|var|model\.|layers\.|Dense|Conv2D|MaxPooling2D)\b/g,
      ) || []
    ).length;
    const hasCodeOperators = /=>|[{};]|(?:^|[\s])(?:==|!=|<=|>=|:=|=)(?:[\s]|$)/.test(
      single,
    );
    const looksLikeAssignment = /^[a-zA-Z_][a-zA-Z0-9_]*\s*[:=]\s*.+$/.test(
      single,
    );
    const looksLikeFunctionDecl =
      /^(?:async\s+)?(?:function|def|class)\b/.test(single) ||
      /^[a-zA-Z_][a-zA-Z0-9_]*\s*\([^)]*\)\s*(?:\{|:|=>)\s*$/.test(single);
    return (
      ((score >= 1 || looksLikeAssignment || looksLikeFunctionDecl) &&
        hasCodeOperators) ||
      (single.length > 120 && denseCodeHits >= 4)
    );
  }
  return score >= 2;
}

function isLikelyCodeLine(line: string): boolean {
  const t = line.trim();
  if (!t) return false;
  if (/^[-*]\s+/.test(t) || /^\d+\.\s+/.test(t)) return false;
  if (
    /^(import|from|export|const|let|var|function|class|interface|type|def|return|if|else|for|while|try|except|public|private|protected|using|namespace|package)\b/.test(
      t,
    )
  )
    return true;
  if (/^#include\b/.test(t)) return true;
  if (/=>/.test(t)) return true;
  if (/^[a-zA-Z_][a-zA-Z0-9_]*\s*\(.*\)\s*[:{]?$/.test(t)) return true;
  const symbolHits = (t.match(/[{}()[\];=<>]/g) || []).length;
  return symbolHits >= 3;
}

function fenceLikelyCodeBlocks(
  text: string,
  preferredLanguage = "text",
): string {
  const source = String(text ?? "");
  if (!source.trim()) return "";
  if (source.includes("```") || source.includes("~~~")) return source;

  const lines = source.replace(/\r/g, "").split("\n");
  const out: string[] = [];
  const codeBuf: string[] = [];
  const textBuf: string[] = [];

  const flushText = () => {
    if (!textBuf.length) return;
    out.push(textBuf.join("\n"));
    textBuf.length = 0;
  };
  const flushCode = () => {
    if (!codeBuf.length) return;
    out.push(`\`\`\`${preferredLanguage}\n${codeBuf.join("\n")}\n\`\`\``);
    codeBuf.length = 0;
  };

  for (const line of lines) {
    if (isLikelyCodeLine(line)) {
      codeBuf.push(line);
      continue;
    }
    if (codeBuf.length >= 2) {
      flushText();
      flushCode();
    } else if (codeBuf.length) {
      textBuf.push(...codeBuf);
      codeBuf.length = 0;
    }
    textBuf.push(line);
  }

  if (codeBuf.length >= 2) {
    flushText();
    flushCode();
  } else if (codeBuf.length) {
    textBuf.push(...codeBuf);
  }
  flushText();

  return out.join("\n").trim();
}

function formatDenseAssistantOutput(text: string): string {
  let out = String(text ?? "").replace(/\r\n/g, "\n");
  if (!out.trim()) return "";

  const newlineCount = (out.match(/\n/g) || []).length;
  const dense = out.length > 280 && newlineCount < 8;
  if (!dense) return out.trim();

  out = out.replace(/```[ \t]+(?=#{1,6}\s)/g, "\n");
  out = out.replace(/\s+(?=```)/g, "\n");
  out = out.replace(/\s+(?=#{1,6}\s)/g, "\n");
  out = out.replace(/\s+(?=\d+\.\s)/g, "\n");
  out = out.replace(/\s+(?=-\s)/g, "\n");
  out = out.replace(
    /\s+(?=(?:from|import|def|class|return|if|elif|else|for|while|try|except)\b)/g,
    "\n",
  );
  out = out.replace(
    /\s+(?=(?:const|let|var|function|interface|type|export|public|private|protected|package|namespace|using)\b)/g,
    "\n",
  );
  out = out.replace(/\s+(?=(?:model|layers)\.)/g, "\n");
  out = out.replace(/\s+(?=#\s)/g, "\n");
  out = out.replace(/\n{3,}/g, "\n\n");
  return out.trim();
}

function ensureBalancedFence(text: string, fence: "```" | "~~~"): string {
  const count = (
    text.match(new RegExp(fence.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g")) ||
    []
  ).length;
  if (count % 2 === 0) return text;
  return `${text}\n${fence}`;
}

function normalizeAssistantOutput(
  raw: string,
  preferredLanguage = "text",
): string {
  let cleaned = String(raw ?? "")
    .replace(/\r\n/g, "\n")
    .trim();
  if (!cleaned) {
    return "No response returned by the model.";
  }
  cleaned = formatDenseAssistantOutput(cleaned);
  cleaned = cleaned.replace(/```[ \t]+(?=#{1,6}\s)/g, "\n");
  cleaned = ensureBalancedFence(cleaned, "```");
  cleaned = ensureBalancedFence(cleaned, "~~~");

  if (cleaned.includes("```") || cleaned.includes("~~~")) {
    return cleaned;
  }
  const mixed = fenceLikelyCodeBlocks(cleaned, preferredLanguage);
  if (mixed.includes("```")) return mixed;
  if (looksLikeStandaloneCode(cleaned)) {
    return `\`\`\`${preferredLanguage}\n${cleaned}\n\`\`\``;
  }
  return cleaned;
}

function renderDiffAsCodeBlocks(raw: string): string | undefined {
  if (!maybeExtractDiff(raw)) return undefined;
  const lines = raw.split(/\r?\n/);
  const blocks: string[] = [];

  let currentFile = "";
  let currentCode: string[] = [];
  const flush = () => {
    if (!currentFile || !currentCode.length) {
      currentCode = [];
      return;
    }
    const lang = guessLanguageTagFromPath(currentFile);
    blocks.push(
      `### ${currentFile}\n\`\`\`${lang}\n${currentCode.join("\n")}\n\`\`\``,
    );
    currentCode = [];
  };

  for (const line of lines) {
    if (line.startsWith("+++ ")) {
      flush();
      const candidate = line.replace("+++ ", "").trim();
      currentFile = candidate.replace(/^b\//, "").replace(/^a\//, "");
      continue;
    }
    if (
      line.startsWith("diff --git") ||
      line.startsWith("@@") ||
      line.startsWith("--- ")
    ) {
      continue;
    }
    if (line.startsWith("+") && !line.startsWith("+++")) {
      currentCode.push(line.slice(1));
    }
  }
  flush();
  if (!blocks.length) return undefined;
  return `Here is the generated code:\n\n${blocks.join("\n\n")}`;
}

function resolveWorkspacePath(
  workspaceRoot: string,
  relativePath: string,
): string {
  const safeRel = relativePath.replace(/^[\\/]+/, "");
  const full = path.resolve(workspaceRoot, safeRel);
  const rel = path.relative(workspaceRoot, full);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error("Path is outside the workspace.");
  }
  return full;
}

function defaultExtensionForLanguage(language: string): string {
  const lang = language.toLowerCase();
  if (["ts", "typescript", "tsx"].includes(lang)) return ".ts";
  if (["js", "javascript", "jsx"].includes(lang)) return ".js";
  if (["py", "python"].includes(lang)) return ".py";
  if (lang === "go") return ".go";
  if (lang === "java") return ".java";
  if (["cs", "csharp"].includes(lang)) return ".cs";
  if (lang === "json") return ".json";
  if (["yaml", "yml"].includes(lang)) return ".yml";
  if (lang === "md") return ".md";
  return ".txt";
}

async function runSlashCommand(
  input: string,
  rag: RagService,
  memory: MemoryManager,
  client: OllamaClient,
  settings: ReturnType<typeof getSettings>,
  state: ExtensionState,
): Promise<string | undefined> {
  const line = input.trim();
  if (!line.startsWith("/")) return undefined;
  const [cmd] = line.split(/\s+/);

  if (cmd === "/help") {
    return [
      "Supported slash commands:",
      "- /help",
      "- /index",
      "- /memory",
      "- /models",
      "- /files",
      "- /device",
      "- /new",
      "- /clear",
      "",
      "Mentions:",
      "- @file:path/to/file",
      "- @selection",
      "- @diagnostics",
      "- @activeFile",
      "- @workspace",
    ].join("\n");
  }

  if (cmd === "/index") {
    const count = await rag.indexWorkspace();
    return `Indexed ${count} file(s).`;
  }

  if (cmd === "/memory") {
    await memory.updateMemoryNow(
      client,
      settings.activeModel,
      rag.formatRetrievedForPrompt(rag.getLastRetrieved()),
    );
    return "Project memory updated.";
  }

  if (cmd === "/models") {
    return state.installedModels.length
      ? `Installed models:\n${state.installedModels.map((m) => `- ${m.name}`).join("\n")}`
      : "No installed models found.";
  }

  if (cmd === "/files") {
    const files = await vscode.workspace.findFiles(
      "**/*",
      "**/{node_modules,.git,.codecontinuum-ai,.project-ai,dist,out,coverage,artifacts}/**",
      120,
    );
    if (!files.length) return "No workspace files found.";
    return `Workspace files (top ${files.length}):\n${files.map((u) => `- ${vscode.workspace.asRelativePath(u)}`).join("\n")}`;
  }

  if (cmd === "/device") {
    const gpuText = state.deviceProfile?.gpus?.length
      ? state.deviceProfile.gpus
          .map((g) => `${g.name} (${formatGb(g.vramBytes)})`)
          .join(", ")
      : "unavailable";
    return [
      "Device profile:",
      `- CPU: ${state.deviceProfile?.cpuModel ?? "unavailable"}`,
      `- RAM: ${state.deviceProfile ? formatGb(state.deviceProfile.totalRamBytes) : "unavailable"}`,
      `- GPU: ${gpuText}`,
    ].join("\n");
  }

  return "Unknown command. Use /help.";
}

export async function activate(
  context: vscode.ExtensionContext,
): Promise<void> {
  const logger = new Logger();
  context.subscriptions.push(logger);
  let activeRequestController: AbortController | undefined;

  const state: ExtensionState = {
    installedModels: [],
    sessions: [],
    currentContextMode: "model-rag-memory",
    draftPrompt: "",
  };

  const savedContextMode = context.workspaceState.get<ContextMode>(
    CHAT_CONTEXT_MODE_KEY,
  );
  if (
    savedContextMode &&
    ["model-only", "model-rag", "model-rag-memory"].includes(savedContextMode)
  ) {
    state.currentContextMode = savedContextMode;
  }
  const savedDraftPrompt = context.workspaceState.get<string>(
    CHAT_DRAFT_PROMPT_KEY,
  );
  if (typeof savedDraftPrompt === "string") {
    state.draftPrompt = savedDraftPrompt;
  }
  await context.workspaceState.update("codeContinuumAI.chatMode", undefined);
  await context.workspaceState.update(
    "codeContinuumAI.chatPendingEdit",
    undefined,
  );

  const client = new OllamaClient();
  const installer = new OllamaInstaller(logger);
  const processManager = new OllamaProcessManager(context, client, logger);
  const memory = new MemoryManager(logger);
  const rag = new RagService(memory, logger, () => client);
  const patchService = new PatchService(context, logger);
  const assistant = new AssistantService(client, memory, rag, logger);

  const ensureDevice = async (
    refresh = false,
  ): Promise<DeviceProfile | undefined> => {
    if (!refresh && state.deviceProfile) return state.deviceProfile;
    if (!refresh) {
      const cached = context.globalState.get<DeviceProfile>(DEVICE_PROFILE_KEY);
      if (cached) {
        state.deviceProfile = cached;
        return cached;
      }
    }
    try {
      const profile = await detectDeviceProfile();
      state.deviceProfile = profile;
      await context.globalState.update(DEVICE_PROFILE_KEY, profile);
      const ctx = recommendContextWindow(profile);
      const inspected = vscode.workspace
        .getConfiguration("codeContinuumAI")
        .inspect<number>("contextWindow");
      if (!inspected?.workspaceValue && !inspected?.globalValue) {
        await updateSetting("contextWindow", ctx);
      }
      return profile;
    } catch (e) {
      logger.warn(`Device detection failed: ${String(e)}`);
      return state.deviceProfile;
    }
  };

  const refreshModels = async (): Promise<void> => {
    try {
      const s = getSettings();
      client.refreshFromSettings(s.ollamaHost, s.ollamaPort);
      state.installedModels = await client.listInstalledModels();
    } catch (e) {
      logger.warn(`List models failed: ${String(e)}`);
      state.installedModels = [];
    }
  };

  const saveSessions = async (): Promise<void> => {
    await memory.saveSessions(state.sessions);
  };

  const saveChatUiState = async (): Promise<void> => {
    await context.workspaceState.update(
      CHAT_CONTEXT_MODE_KEY,
      state.currentContextMode,
    );
    await context.workspaceState.update(
      CHAT_DRAFT_PROMPT_KEY,
      state.draftPrompt,
    );
    await context.workspaceState.update(
      CHAT_ACTIVE_SESSION_KEY,
      state.activeSessionId,
    );
  };

  const chatView = new ChatViewProvider(context.extensionUri, {
    onSend: async (payload) => {
      chatView.setBusy(true);
      const requestController = new AbortController();
      activeRequestController?.abort();
      activeRequestController = requestController;
      let streamed = "";
      let preferredLanguage = "text";
      try {
        state.currentContextMode = payload.contextMode;
        state.draftPrompt = "";
        await saveChatUiState();

        const editor = vscode.window.activeTextEditor;
        const activeFileRelativePath = editor
          ? vscode.workspace.asRelativePath(editor.document.uri)
          : undefined;
        preferredLanguage = guessLanguageTagFromPath(activeFileRelativePath);
        const settings = getSettings();
        const slash = await runSlashCommand(
          payload.text,
          rag,
          memory,
          client,
          settings,
          state,
        );
        if (slash) {
          chatView.completeAssistantMessage(
            normalizeAssistantOutput(slash, preferredLanguage),
          );
          chatView.setBusy(false);
          return;
        }

        const contextMode = payload.contextMode as ContextMode;

        let finalText = "";
        const result = await assistant.chat(
          {
            userMessage: payload.text,
            history: payload.history,
            sessionId: payload.sessionId,
            mode: "ask",
            contextMode,
            attachments: payload.attachments,
            autoUpdateMemory: payload.autoMemory,
          },
          (token) => {
            streamed += token;
            chatView.appendAssistantToken(token);
          },
          requestController.signal,
        );
        const rawResponse = result.response || streamed;
        const renderedFromDiff = renderDiffAsCodeBlocks(rawResponse);
        finalText = normalizeAssistantOutput(
          renderedFromDiff ?? rawResponse,
          preferredLanguage,
        );
        chatView.completeAssistantMessage(finalText);

        const session = getSession(state, payload.sessionId);
        if (session) {
          const now = Date.now();
          const prev = payload.history.slice();
          session.turns = [
            ...prev,
            { id: `u-${now}`, role: "user", content: payload.text },
            { id: `a-${now}`, role: "assistant", content: finalText },
          ];
          session.updatedAt = now;
          if (!session.title || session.title === "New Session") {
            session.title = payload.text.slice(0, 48) || "New Session";
          }
          await saveSessions();
        }
      } catch (e) {
        const aborted =
          requestController.signal.aborted ||
          (e instanceof Error && /abort/i.test(e.name)) ||
          (e instanceof Error && /aborted/i.test(e.message));
        if (aborted) {
          const stoppedText = streamed.trim()
            ? `${normalizeAssistantOutput(streamed, preferredLanguage)}\n\n_Generation stopped by user._`
            : "_Generation stopped by user._";
          chatView.completeAssistantMessage(stoppedText);
          const session = getSession(state, payload.sessionId);
          if (session) {
            const now = Date.now();
            const prev = payload.history.slice();
            session.turns = [
              ...prev,
              { id: `u-${now}`, role: "user", content: payload.text },
              { id: `a-${now}`, role: "assistant", content: stoppedText },
            ];
            session.updatedAt = now;
            if (!session.title || session.title === "New Session") {
              session.title = payload.text.slice(0, 48) || "New Session";
            }
            await saveSessions();
          }
        } else {
          chatView.showError(String(e));
        }
      } finally {
        if (activeRequestController === requestController) {
          activeRequestController = undefined;
        }
        chatView.setBusy(false);
      }
    },
    onStopGeneration: async () => {
      if (!activeRequestController) return;
      activeRequestController.abort();
    },
    onSetActiveModel: async (modelName) => {
      if (!modelName) return;
      await updateSetting("activeModel", modelName);
      await processManager.refreshStatusBar();
      await chatView.refreshState();
    },
    onSetEmbeddingModel: async (modelName) => {
      if (!modelName) return;
      await updateSetting("embeddingModel", modelName);
      await rag
        .refreshEmbeddingProvider()
        .catch((e) =>
          logger.warn(`Embedding provider refresh failed: ${String(e)}`),
        );
      await chatView.refreshState();
    },
    onRefreshModels: async () => {
      await refreshModels();
      await modelsView.refresh();
    },
    onPersistSessions: async (
      sessions,
      activeSessionId,
      contextMode,
      draftPrompt,
      deletedSessionIds,
    ) => {
      const deleted = Array.isArray(deletedSessionIds)
        ? deletedSessionIds.filter(Boolean)
        : [];
      if (deleted.length) {
        await memory.deleteSessionMemories(deleted);
      }
      state.sessions = sessions.filter((s) => !deleted.includes(s.id));
      state.activeSessionId = activeSessionId;
      if (
        state.activeSessionId &&
        !state.sessions.some((s) => s.id === state.activeSessionId)
      ) {
        state.activeSessionId = state.sessions[0]?.id;
      }
      await saveSessions();
      if (
        contextMode &&
        ["model-only", "model-rag", "model-rag-memory"].includes(contextMode)
      ) {
        state.currentContextMode = contextMode;
      }
      if (typeof draftPrompt === "string") {
        state.draftPrompt = draftPrompt;
      }
      await saveChatUiState();
    },
    onInsertCode: async (code) => {
      if (!code.trim()) return;
      const editor = vscode.window.activeTextEditor;
      if (!editor) {
        vscode.window.showWarningMessage(
          "No active editor to insert code into.",
        );
        return;
      }
      await editor.edit((edit) => {
        edit.insert(editor.selection.active, code);
      });
    },
    onApplyCodeToExisting: async (code) => {
      if (!code.trim()) return;
      const files = await vscode.workspace.findFiles(
        "**/*",
        "**/{node_modules,.git,.codecontinuum-ai,.project-ai,dist,out,coverage,artifacts}/**",
        5000,
      );
      if (!files.length) {
        vscode.window.showInformationMessage("No workspace files found.");
        return;
      }
      const picked = await vscode.window.showQuickPick(
        files.map((u) => ({
          label: vscode.workspace.asRelativePath(u),
          uri: u,
        })),
        { title: "Select file to apply code" },
      );
      if (!picked) return;

      const mode = await vscode.window.showQuickPick(
        [
          {
            label: "Replace file content",
            description: "Overwrite the file with this code.",
          },
          {
            label: "Append to end",
            description: "Append this code to the file.",
          },
        ],
        { title: `Apply code to ${picked.label}` },
      );
      if (!mode) return;

      const doc = await vscode.workspace.openTextDocument(picked.uri);
      const editor = await vscode.window.showTextDocument(doc, {
        preview: false,
      });
      await editor.edit((edit) => {
        if (mode.label.startsWith("Replace")) {
          const fullRange = new vscode.Range(
            doc.positionAt(0),
            doc.positionAt(doc.getText().length),
          );
          edit.replace(fullRange, code);
        } else {
          edit.insert(
            doc.positionAt(doc.getText().length),
            (doc.getText().endsWith("\n") ? "" : "\n") + code,
          );
        }
      });
      await doc.save();
      await chatView.refreshState();
    },
    onApplyCodeToNew: async (code, language) => {
      if (!code.trim()) return;
      const ws = workspaceFolder();
      const suggestedExt = defaultExtensionForLanguage(language);
      let relPath = await vscode.window.showInputBox({
        prompt: "New file path (relative to workspace)",
        placeHolder: `src/generated${suggestedExt}`,
      });
      if (!relPath) return;
      if (!path.extname(relPath)) relPath += suggestedExt;

      const full = resolveWorkspacePath(ws.uri.fsPath, relPath);
      await fs.mkdir(path.dirname(full), { recursive: true });
      await fs.writeFile(full, code, "utf8");
      const doc = await vscode.workspace.openTextDocument(
        vscode.Uri.file(full),
      );
      await vscode.window.showTextDocument(doc, { preview: false });
      await chatView.refreshState();
    },
    onOpenCitation: async (citationPath, startLine) => {
      const ws = workspaceFolder();
      const full = resolveWorkspacePath(ws.uri.fsPath, citationPath);
      const uri = vscode.Uri.file(full);
      const doc = await vscode.workspace.openTextDocument(uri);
      const editor = await vscode.window.showTextDocument(doc, {
        preview: false,
      });
      const pos = new vscode.Position(Math.max(0, startLine - 1), 0);
      editor.selection = new vscode.Selection(pos, pos);
      editor.revealRange(
        new vscode.Range(pos, pos),
        vscode.TextEditorRevealType.InCenter,
      );
    },
    onReviewEdit: async (undoId) => {
      if (!undoId) return;
      vscode.window.showInformationMessage(
        "Ask mode is active. No tracked edit to review.",
      );
    },
    onUndoEdit: async (undoId) => {
      if (!undoId) {
        vscode.window.showWarningMessage("No undo action is available.");
        return;
      }
      vscode.window.showInformationMessage(
        "Ask mode is active. No tracked edit to undo.",
      );
    },
    onKeepEdit: async (undoId) => {
      if (!undoId) return;
      vscode.window.showInformationMessage(
        "Ask mode is active. No tracked edit to keep.",
      );
    },
    getState: async () => {
      if (!state.installedModels.length) await refreshModels();
      const s = getSettings();
      return {
        activeModel: s.activeModel,
        models: state.installedModels,
        embeddingModel: s.embeddingModel,
        embeddingModels: availableEmbeddingModels(
          state.installedModels,
          s.embeddingModel,
        ),
        autoMemory: s.autoUpdateMemory,
        extensionVersion: context.extension.packageJSON.version,
        sessions: state.sessions,
        activeSessionId: state.activeSessionId,
        currentContextMode: state.currentContextMode,
        draftPrompt: state.draftPrompt,
      };
    },
  });

  const modelsView = new ModelsViewProvider(context.extensionUri, {
    onRefresh: async () => {
      await refreshModels();
      await ensureDevice(false);
    },
    onSetActive: async (model) => {
      await updateSetting("activeModel", model);
      await processManager.refreshStatusBar();
      vscode.window.showInformationMessage(`Active model: ${model}`);
    },
    onPull: async (model) => {
      if (getSettings().safeMode) throw new Error("Safe mode enabled.");
      await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: `Pulling ${model}`,
        },
        async (progress) => {
          await client.pullModel(model, (msg) =>
            progress.report({ message: msg }),
          );
        },
      );
      await refreshModels();
      await chatView.refreshState();
    },
    onRemove: async (model) => {
      if (getSettings().safeMode) throw new Error("Safe mode enabled.");
      const ans = await vscode.window.showWarningMessage(
        `Remove model ${model}?`,
        "Remove",
        "Cancel",
      );
      if (ans !== "Remove") return;
      await client.removeModel(model);
      await refreshModels();
      await chatView.refreshState();
    },
    getState: async () => {
      if (!state.installedModels.length) await refreshModels();
      const profile = await ensureDevice(false);
      const recos: RecommendedModel[] = profile ? recommendModels(profile) : [];
      return {
        activeModel: getSettings().activeModel,
        installedModels: state.installedModels.map((m) => m.name),
        recommendedModels: recos,
      };
    },
  });

  const deviceView = new DeviceViewProvider(context.extensionUri, {
    onRefresh: async () => {
      await ensureDevice(true);
      await processManager.refreshStatusBar();
    },
    getState: async () => {
      const profile = await ensureDevice(false);
      return {
        profile,
        recommendedContext: profile
          ? recommendContextWindow(profile)
          : getSettings().contextWindow,
        recommendations: profile ? recommendModels(profile) : [],
      };
    },
  });

  context.subscriptions.push(
    processManager,
    vscode.window.registerWebviewViewProvider(
      ChatViewProvider.viewType,
      chatView,
    ),
    vscode.window.registerWebviewViewProvider(
      ModelsViewProvider.viewType,
      modelsView,
    ),
    vscode.window.registerWebviewViewProvider(
      DeviceViewProvider.viewType,
      deviceView,
    ),
    vscode.workspace.onDidSaveTextDocument((doc) =>
      rag.scheduleIndexDocument(doc),
    ),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("codeContinuumAI")) {
        const s = getSettings();
        client.refreshFromSettings(s.ollamaHost, s.ollamaPort);
        if (event.affectsConfiguration("codeContinuumAI.embeddingModel")) {
          void rag
            .refreshEmbeddingProvider()
            .catch((e) =>
              logger.warn(`Embedding provider refresh failed: ${String(e)}`),
            );
        }
        void processManager.refreshStatusBar();
        void chatView.refreshState();
      }
    }),
  );

  const register = (command: string, fn: (...args: any[]) => Promise<void>) => {
    context.subscriptions.push(
      vscode.commands.registerCommand(command, async (...args: any[]) => {
        try {
          await fn(...args);
        } catch (e) {
          logger.error(`Command failed: ${command}`, e);
          vscode.window.showErrorMessage(
            `CodeContinuum AI: ${e instanceof Error ? e.message : String(e)}`,
          );
        }
      }),
    );
  };

  register("codeContinuumAI.installOllama", async () => {
    if (getSettings().safeMode) throw new Error("Safe mode enabled.");
    if (await installer.installWindowsInteractive()) {
      await refreshModels();
      await modelsView.refresh();
      await processManager.refreshStatusBar();
      await chatView.refreshState();
    }
  });

  register("codeContinuumAI.startOllama", async () => {
    await processManager.start();
    vscode.window.showInformationMessage("Ollama started.");
  });

  register("codeContinuumAI.stopOllama", async () => {
    await processManager.stop();
    vscode.window.showInformationMessage("Ollama stopped.");
  });

  register("codeContinuumAI.checkOllamaStatus", async () => {
    const st = await processManager.status();
    const version = await client.version().catch(() => "unavailable");
    await processManager.refreshStatusBar();
    vscode.window.showInformationMessage(
      st.running
        ? `Ollama running | model: ${st.activeModel} | version: ${version}`
        : "Ollama is stopped.",
    );
  });

  register("codeContinuumAI.listInstalledModels", async () => {
    await refreshModels();
    const names = state.installedModels.map((m) => m.name);
    if (!names.length) {
      vscode.window.showInformationMessage("No models installed.");
      return;
    }
    await vscode.window.showQuickPick(names, { title: "Installed models" });
  });

  register("codeContinuumAI.browseRecommendedModels", async () => {
    const profile = await ensureDevice(false);
    const recos = profile ? recommendModels(profile) : [];
    const picked = await vscode.window.showQuickPick(
      recos.map((r) => ({
        label: r.model.displayName,
        description: r.model.name,
        detail: `${r.model.tags.join(", ")} | ~${r.model.approxVramGbQ4} GB Q4${r.warning ? ` | ${r.warning}` : ""}`,
      })),
      { title: "Recommended models" },
    );
    if (picked?.description) {
      await vscode.commands.executeCommand(
        "codeContinuumAI.pullModel",
        picked.description,
      );
    }
  });

  register("codeContinuumAI.pullModel", async (modelArg?: string) => {
    if (getSettings().safeMode) throw new Error("Safe mode enabled.");
    const model =
      modelArg ??
      (await vscode.window.showInputBox({ prompt: "Model name to pull" }));
    if (!model) return;
    await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: `Pulling ${model}`,
      },
      async (progress) => {
        await client.pullModel(model, (msg) =>
          progress.report({ message: msg }),
        );
      },
    );
    await refreshModels();
    await modelsView.refresh();
    await chatView.refreshState();
  });

  register("codeContinuumAI.removeModel", async () => {
    if (getSettings().safeMode) throw new Error("Safe mode enabled.");
    await refreshModels();
    const selected = await vscode.window.showQuickPick(
      state.installedModels.map((m) => m.name),
      { title: "Remove model" },
    );
    if (!selected) return;
    await client.removeModel(selected);
    await refreshModels();
    await modelsView.refresh();
    await chatView.refreshState();
  });

  register("codeContinuumAI.refreshDeviceProfile", async () => {
    const profile = await ensureDevice(true);
    await deviceView.refresh();
    if (profile) {
      vscode.window.showInformationMessage(
        `Profile refreshed: RAM ${formatGb(profile.totalRamBytes)}, GPU ${profile.gpus.map((g) => `${g.name} (${formatGb(g.vramBytes)})`).join(", ")}`,
      );
    }
  });

  register("codeContinuumAI.chat", async () => {
    await chatView.focus();
  });

  register("codeContinuumAI.explainSelection", async () => {
    await showMarkdown("Explain Selection", await assistant.explainSelection());
  });

  register("codeContinuumAI.refactorSelection", async () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor) throw new Error("No active editor.");
    const code =
      editor.document.getText(editor.selection) || editor.document.getText();
    const diff = await assistant.requestEditDiff(
      "Refactor selected code while preserving behavior. Return unified diff only.",
      `File: ${vscode.workspace.asRelativePath(editor.document.uri)}\n\n${code.slice(0, 14000)}`,
    );
    await patchService.previewAndApply(diff);
  });

  register("codeContinuumAI.generateTestsForSelection", async () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor) throw new Error("No active editor.");
    const code =
      editor.document.getText(editor.selection) || editor.document.getText();
    const diff = await assistant.requestEditDiff(
      "Generate tests for selected code. Return unified diff only.",
      `File: ${vscode.workspace.asRelativePath(editor.document.uri)}\n\n${code.slice(0, 14000)}`,
    );
    await patchService.previewAndApply(diff);
  });

  register("codeContinuumAI.fixDiagnostics", async () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor) throw new Error("No active editor.");
    const diagnostics = vscode.languages.getDiagnostics(editor.document.uri);
    const code =
      editor.document.getText(editor.selection) || editor.document.getText();
    const payload = [
      `File: ${vscode.workspace.asRelativePath(editor.document.uri)}`,
      "Diagnostics:",
      diagnostics
        .map((d) => `- ${d.message} at line ${d.range.start.line + 1}`)
        .join("\n") || "- none",
      "",
      "Code:",
      code.slice(0, 12000),
    ].join("\n");
    const diff = await assistant.requestEditDiff(
      "Fix diagnostics. Return unified diff only.",
      payload,
    );
    await patchService.previewAndApply(diff);
  });

  register("codeContinuumAI.createFileFromPrompt", async () => {
    const ws = workspaceFolder();
    const relPath = await vscode.window.showInputBox({
      prompt: "New file path (relative)",
      placeHolder: "src/newFile.ts",
    });
    if (!relPath) return;
    const prompt = await vscode.window.showInputBox({
      prompt: "Describe desired file content",
    });
    if (!prompt) return;
    const s = getSettings();
    const content = await client.generate(
      s.activeModel,
      `Generate file contents only (no markdown fences).\nPath: ${relPath}\nRequest: ${prompt}`,
      { num_ctx: s.contextWindow },
    );
    const full = path.resolve(ws.uri.fsPath, relPath);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, content, "utf8");
    await vscode.window.showTextDocument(vscode.Uri.file(full), {
      preview: false,
    });
  });

  register("codeContinuumAI.applyPatch", async () => {
    await patchService.previewAndApply(await getPatchInput());
  });

  register("codeContinuumAI.initializeProjectMemory", async () => {
    await memory.initializeProjectMemory();
    vscode.window.showInformationMessage(
      "Initialized .codecontinuum-ai project memory.",
    );
  });

  register("codeContinuumAI.openProjectMemory", async () => {
    await memory.openProjectMemory();
  });

  register("codeContinuumAI.updateMemoryNow", async () => {
    const s = getSettings();
    await memory.updateMemoryNow(
      client,
      s.activeModel,
      rag.formatRetrievedForPrompt(rag.getLastRetrieved()),
    );
    vscode.window.showInformationMessage("Project memory updated.");
  });

  register("codeContinuumAI.indexWorkspace", async () => {
    await memory.initializeProjectMemory();
    await rag.initialize();
    await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: "Indexing workspace",
      },
      async (progress) => {
        const count = await rag.indexWorkspace(progress);
        progress.report({ message: `Indexed ${count} files` });
      },
    );
  });

  register("codeContinuumAI.showRetrievedContext", async () => {
    const retrieved = rag.getLastRetrieved();
    if (!retrieved.length) {
      vscode.window.showInformationMessage("No retrieved context yet.");
      return;
    }
    const pick = await vscode.window.showQuickPick(
      retrieved.map((r) => ({
        label: `${r.chunk.filePath}:${r.chunk.startLine}-${r.chunk.endLine}`,
        description: `score=${r.score.toFixed(3)}`,
        detail: r.chunk.text.slice(0, 180).replace(/\s+/g, " "),
      })),
      { title: "Retrieved context" },
    );
    if (!pick) return;
    const [filePart, range] = pick.label.split(":");
    const line = Number.parseInt((range ?? "1").split("-")[0], 10);
    const target = vscode.Uri.file(
      path.resolve(workspaceFolder().uri.fsPath, filePart),
    );
    const doc = await vscode.workspace.openTextDocument(target);
    const ed = await vscode.window.showTextDocument(doc, { preview: false });
    const pos = new vscode.Position(Math.max(0, line - 1), 0);
    ed.selection = new vscode.Selection(pos, pos);
    ed.revealRange(
      new vscode.Range(pos, pos),
      vscode.TextEditorRevealType.InCenter,
    );
  });

  register("codeContinuumAI.openInfoPage", async () => {
    const s = getSettings();
    const body = [
      "## Overview",
      "CodeContinuum AI is a local-first coding assistant for long-term projects.",
      "It combines chat/edit/agent workflows with project memory, RAG retrieval, and persistent session history.",
      "",
      "## Current Configuration",
      `- Ollama endpoint: http://${s.ollamaHost}:${s.ollamaPort}`,
      `- Active model: ${s.activeModel}`,
      `- Embedding model: ${s.embeddingModel}`,
      `- Context window: ${s.contextWindow}`,
      `- Max retrieved chunks: ${s.maxRetrievedChunks}`,
      `- Safe mode: ${s.safeMode}`,
      "",
      "## Privacy",
      "- Local processing only",
      "- No cloud API keys required",
      "- Telemetry disabled by default",
    ].join("\n");
    await showMarkdown("CodeContinuum AI - Info", body);
  });

  await memory.initializeProjectMemory().catch(() => undefined);
  state.sessions = await memory.loadSessions();
  const savedActiveSessionId = context.workspaceState.get<string>(
    CHAT_ACTIVE_SESSION_KEY,
  );
  if (
    savedActiveSessionId &&
    state.sessions.some((s) => s.id === savedActiveSessionId)
  ) {
    state.activeSessionId = savedActiveSessionId;
  } else if (state.sessions.length) {
    state.activeSessionId = state.sessions[0].id;
  }
  await saveChatUiState();

  await rag
    .initialize()
    .catch((e) => logger.warn(`RAG init warning: ${String(e)}`));
  await ensureDevice(false);
  await refreshModels();
  await processManager.refreshStatusBar();
}

export function deactivate(): void {
  // no-op
}

