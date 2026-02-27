import * as fs from "fs/promises";
import * as path from "path";
import * as vscode from "vscode";
import { getSettings } from "../config";
import { Logger } from "../logging";
import { MemoryManager } from "../memory/manager";
import { OllamaChatMessage, OllamaClient } from "../ollama/client";
import { buildChatPrompt, buildEditPrompt, SYSTEM_PROMPT } from "../prompts";
import { RagService } from "../rag/indexer";
import { chunkText } from "../rag/chunker";
import { ChatAttachment, ChatMode, ChatTurn, ContextMode, RetrievedChunk } from "../types";

export interface ChatRequest {
  userMessage: string;
  history: ChatTurn[];
  sessionId: string;
  mode: ChatMode;
  contextMode: ContextMode;
  attachments: ChatAttachment[];
  autoUpdateMemory: boolean;
}

function turnsToMessages(turns: ChatTurn[], maxTurns = 18): OllamaChatMessage[] {
  return turns.slice(-maxTurns).map((t) => ({ role: t.role, content: t.content }));
}

function isInsideWorkspace(root: string, candidate: string): boolean {
  const rel = path.relative(root, candidate);
  return !rel.startsWith("..") && !path.isAbsolute(rel);
}

function hasInlineCitations(text: string): boolean {
  return /\[[^\]\n:]+(?:\/[^\]\n:]+)*:\d+-\d+\]/.test(text);
}

async function resolveMentions(input: string): Promise<{ clean: string; mentionContext: string }> {
  let clean = input;
  const snippets: string[] = [];

  const fileMatches = Array.from(input.matchAll(/@file:([^\s]+)/g));
  for (const match of fileMatches) {
    const rel = match[1];
    const ws = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!ws) continue;
    const full = path.resolve(ws, rel);
    if (!isInsideWorkspace(ws, full)) {
      snippets.push(`[mention:file:${rel}] blocked (outside workspace)`);
      clean = clean.replace(match[0], "").trim();
      continue;
    }
    try {
      const content = await fs.readFile(full, "utf8");
      snippets.push(`[mention:file:${rel}]\n${content.slice(0, 7000)}`);
    } catch {
      snippets.push(`[mention:file:${rel}] unreadable`);
    }
    clean = clean.replace(match[0], "").trim();
  }

  if (clean.includes("@selection")) {
    const editor = vscode.window.activeTextEditor;
    if (editor) {
      const text = editor.document.getText(editor.selection) || editor.document.getText();
      snippets.push(`[mention:selection:${vscode.workspace.asRelativePath(editor.document.uri)}]\n${text.slice(0, 7000)}`);
    }
    clean = clean.replace(/@selection/g, "").trim();
  }


  if (clean.includes("@diagnostics")) {
    const editor = vscode.window.activeTextEditor;
    if (editor) {
      const diagnostics = vscode.languages.getDiagnostics(editor.document.uri);
      const text = diagnostics.map((d) => `- ${d.message} at line ${d.range.start.line + 1}`).join("\n") || "- none";
      snippets.push(`[mention:diagnostics:${vscode.workspace.asRelativePath(editor.document.uri)}]\n${text}`);
    }
    clean = clean.replace(/@diagnostics/g, "").trim();
  }

  if (clean.includes("@activeFile")) {
    const editor = vscode.window.activeTextEditor;
    if (editor) {
      snippets.push(`[mention:activeFile:${vscode.workspace.asRelativePath(editor.document.uri)}]\n${editor.document.getText().slice(0, 9000)}`);
    }
    clean = clean.replace(/@activeFile/g, "").trim();
  }

  if (clean.includes("@workspace")) {
    const files = await vscode.workspace.findFiles(
      "**/*",
      "**/{node_modules,.git,.codecontinuum-ai,.project-ai,dist,out,coverage,artifacts}/**",
      200,
    );
    const listing = files.slice(0, 160).map((u) => `- ${vscode.workspace.asRelativePath(u)}`).join("\n");
    snippets.push(`[mention:workspace]\n${listing || "(no files found)"}`);
    clean = clean.replace(/@workspace/g, "").trim();
  }

  return { clean, mentionContext: snippets.join("\\n\\n") };
}

interface AttachmentRetrievedChunk {
  sourceName: string;
  startLine: number;
  endLine: number;
  text: string;
  score: number;
}

function tokenize(input: string): string[] {
  return input
    .toLowerCase()
    .split(/[^a-z0-9_]+/g)
    .filter((t) => t.length >= 2)
    .slice(0, 200);
}

function scoreChunk(queryTokens: Set<string>, text: string): number {
  if (!queryTokens.size) return 0;
  const tokens = new Set(tokenize(text));
  let overlap = 0;
  for (const t of queryTokens) {
    if (tokens.has(t)) overlap += 1;
  }
  return overlap / Math.max(1, queryTokens.size);
}

function retrieveFromAttachments(attachments: ChatAttachment[], query: string, topK = 4): AttachmentRetrievedChunk[] {
  const queryTokens = new Set(tokenize(query));
  const ranked: AttachmentRetrievedChunk[] = [];
  for (const a of attachments) {
    if (a.kind !== "text" || !a.textContent?.trim()) continue;
    const chunks = chunkText(a.textContent, `attachments/${a.name}`, 1000, 140);
    for (const c of chunks) {
      const score = scoreChunk(queryTokens, c.text);
      if (score <= 0) continue;
      ranked.push({
        sourceName: a.name,
        startLine: c.startLine,
        endLine: c.endLine,
        text: c.text,
        score
      });
    }
  }
  return ranked.sort((a, b) => b.score - a.score).slice(0, Math.max(1, topK));
}

function formatAttachmentRetrieved(chunks: AttachmentRetrievedChunk[]): string {
  return chunks
    .map((c, i) => `[@A${i + 1}] [attachments/${c.sourceName}:${c.startLine}-${c.endLine}]\n${c.text}`)
    .join("\n\n");
}

function buildAttachmentContext(attachments: ChatAttachment[]): { text: string; images: string[] } {
  const textParts: string[] = [];
  const images: string[] = [];

  for (const a of attachments) {
    if (a.kind === "text" && a.textContent) {
      textParts.push(`[attachment:${a.name}]\n${a.textContent.slice(0, 8000)}`);
    } else if (a.kind === "image" && a.imageBase64) {
      images.push(a.imageBase64);
      textParts.push(`[attachment:image:${a.name}]`);
    } else {
      textParts.push(`[attachment:binary:${a.name}] (${a.sizeBytes} bytes)`);
    }
  }

  return { text: textParts.join("\n\n"), images };
}

export class AssistantService {
  constructor(
    private readonly client: OllamaClient,
    private readonly memory: MemoryManager,
    private readonly rag: RagService,
    private readonly logger: Logger
  ) {}

  async chat(
    request: ChatRequest,
    onToken: (token: string) => void,
    signal?: AbortSignal
  ): Promise<{ response: string; retrieved: RetrievedChunk[] }> {
    const s = getSettings();

    const useRag = request.contextMode === "model-rag" || request.contextMode === "model-rag-memory";
    const useMemory = request.contextMode === "model-rag-memory";

    const mentioned = await resolveMentions(request.userMessage);
    const attachments = buildAttachmentContext(request.attachments);
    const attachmentRetrieved = retrieveFromAttachments(request.attachments, mentioned.clean, Math.min(4, s.maxRetrievedChunks));

    const retrieved = useRag ? await this.rag.retrieve(mentioned.clean, s.maxRetrievedChunks) : [];
    const [memory, gitDiff] = useMemory
      ? await Promise.all([this.memory.readMemory(12000), this.memory.gitDiffSnippet(6000)])
      : ["", ""];

    const modeInstruction = request.mode === "edit"
      ? "Mode: EDIT. Return unified diff only unless user asks for explanation."
      : request.mode === "agent"
        ? "Mode: AGENT. You may propose and perform multi-step coding actions. If code changes are needed, prefer unified diff output."
        : "Mode: ASK. Provide direct technical answer.";

    const prompt = buildChatPrompt(
      `${modeInstruction}\n\n${mentioned.clean}`,
      memory,
      [
        this.rag.formatRetrievedForPrompt(retrieved),
        formatAttachmentRetrieved(attachmentRetrieved),
        mentioned.mentionContext,
        attachments.text
      ].filter(Boolean).join("\n\n"),
      gitDiff
    );

    const lastUser: OllamaChatMessage = { role: "user", content: prompt };
    if (attachments.images.length) {
      lastUser.images = attachments.images.slice(0, 4);
    }

    const messages: OllamaChatMessage[] = [
      { role: "system", content: SYSTEM_PROMPT },
      ...turnsToMessages(request.history),
      lastUser
    ];

    const raw = await this.client.chatStream(s.activeModel, messages, { num_ctx: s.contextWindow }, onToken, signal);
    const cites = this.rag.formatCitations(retrieved);
    const final = cites && !hasInlineCitations(raw) ? `${raw}\n\nCitations: ${cites}` : raw;

    await this.memory.logInteraction(mentioned.clean, final, request.sessionId);
    if (useMemory && request.autoUpdateMemory) {
      await this.memory.updateMemoryNow(this.client, s.activeModel, this.rag.formatRetrievedForPrompt(retrieved)).catch((e) => {
        this.logger.warn(`Auto memory update failed: ${String(e)}`);
      });
    }
    return { response: final, retrieved };
  }

  async explainSelection(): Promise<string> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) throw new Error("No active editor.");
    const text = editor.document.getText(editor.selection) || editor.document.getText();
    const prompt = [
      "Explain the selected code concisely.",
      `File: ${vscode.workspace.asRelativePath(editor.document.uri)}`,
      "",
      text.slice(0, 14000)
    ].join("\n");
    const s = getSettings();
    return this.client.generate(s.activeModel, `${SYSTEM_PROMPT}\n\n${prompt}`, { num_ctx: s.contextWindow });
  }

  async requestEditDiff(instruction: string, contextText: string): Promise<string> {
    const s = getSettings();
    const retrieved = await this.rag.retrieve(`${instruction}\n${contextText}`, s.maxRetrievedChunks);
    const retrievedText = this.rag.formatRetrievedForPrompt(retrieved);
    const payload = buildEditPrompt(instruction, `${contextText}\n\nRetrieved:\n${retrievedText}\n\nMemory:\n${await this.memory.readMemory(7000)}`);
    return this.client.generate(s.activeModel, `${SYSTEM_PROMPT}\n\n${payload}`, { num_ctx: s.contextWindow });
  }
}


