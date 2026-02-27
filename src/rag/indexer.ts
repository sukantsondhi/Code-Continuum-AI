import { createHash } from "crypto";
import * as fs from "fs/promises";
import * as path from "path";
import { deserialize, serialize } from "v8";
import * as vscode from "vscode";
import { getSettings } from "../config";
import { Logger } from "../logging";
import { MemoryManager } from "../memory/manager";
import { OllamaClient } from "../ollama/client";
import { RagChunk, RagIndexData, RetrievedChunk } from "../types";
import { chunkText } from "./chunker";
import { cosineSimilarity, EmbeddingProvider, LocalHashEmbeddingProvider, OllamaEmbeddingProvider } from "./embeddings";

const INDEX_VERSION = 1;
const SUPPORTED = new Set([".ts", ".tsx", ".js", ".jsx", ".py", ".java", ".go", ".md", ".json", ".yaml", ".yml"]);

function rel(uri: vscode.Uri): string {
  const ws = vscode.workspace.getWorkspaceFolder(uri);
  return ws ? path.relative(ws.uri.fsPath, uri.fsPath).replace(/\\/g, "/") : uri.fsPath;
}

function hash(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

export class RagService {
  private data: RagIndexData = { version: INDEX_VERSION, updatedAt: new Date().toISOString(), chunks: [] };
  private provider: EmbeddingProvider = new LocalHashEmbeddingProvider();
  private providerReady = false;
  private providerKey = "";
  private pending = new Map<string, NodeJS.Timeout>();
  private last: RetrievedChunk[] = [];

  constructor(private readonly memory: MemoryManager, private readonly logger: Logger, private readonly clientFactory: () => OllamaClient) {}

  async initialize(): Promise<void> {
    await this.memory.initializeProjectMemory();
    await this.loadIndex();
    await this.ensureProvider();
  }

  async refreshEmbeddingProvider(): Promise<void> {
    this.providerReady = false;
    await this.ensureProvider();
  }

  scheduleIndexDocument(doc: vscode.TextDocument): void {
    const ext = path.extname(doc.uri.fsPath).toLowerCase();
    if (!SUPPORTED.has(ext)) return;
    const key = doc.uri.fsPath;
    const ex = this.pending.get(key);
    if (ex) clearTimeout(ex);
    const t = setTimeout(() => {
      void this.indexDocument(doc.uri).catch((e) => this.logger.warn(String(e)));
      this.pending.delete(key);
    }, 900);
    this.pending.set(key, t);
  }

  async indexWorkspace(progress?: vscode.Progress<{ message?: string }>): Promise<number> {
    await this.initialize();
    const files = await vscode.workspace.findFiles(
      "**/*.{ts,tsx,js,jsx,py,java,go,md,json,yaml,yml}",
      "**/{node_modules,.git,dist,out,coverage,.codecontinuum-ai,.project-ai,artifacts}/**",
    );
    let c = 0;
    for (const [i, f] of files.entries()) {
      progress?.report({ message: `Indexing ${i + 1}/${files.length}: ${rel(f)}` });
      await this.indexDocument(f);
      c += 1;
    }
    return c;
  }

  async indexDocument(uri: vscode.Uri): Promise<void> {
    await this.initialize();
    const ext = path.extname(uri.fsPath).toLowerCase();
    if (!SUPPORTED.has(ext)) return;
    const content = await fs.readFile(uri.fsPath, "utf8");
    const file = rel(uri);
    const chunks = chunkText(content, file, 1100, 180);

    const built: RagChunk[] = [];
    for (const chunk of chunks) {
      const h = hash(`${file}:${chunk.startLine}:${chunk.endLine}:${chunk.text}`);
      const emb = await this.provider.embed(chunk.text);
      built.push({
        id: `${file}:${chunk.startLine}-${chunk.endLine}:${h.slice(0, 10)}`,
        filePath: file,
        startLine: chunk.startLine,
        endLine: chunk.endLine,
        text: chunk.text,
        hash: h,
        embedding: emb
      });
    }

    this.data.chunks = this.data.chunks.filter((c) => c.filePath !== file);
    this.data.chunks.push(...built);
    this.data.updatedAt = new Date().toISOString();
    await this.saveIndex();
  }

  async retrieve(query: string, topK = getSettings().maxRetrievedChunks): Promise<RetrievedChunk[]> {
    await this.initialize();
    if (!query.trim() || !this.data.chunks.length) {
      this.last = [];
      return [];
    }
    const q = await this.provider.embed(query);
    const ranked = this.data.chunks
      .map((chunk) => ({ chunk, score: cosineSimilarity(q, chunk.embedding) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, Math.max(1, topK));
    this.last = ranked;
    return ranked;
  }

  getLastRetrieved(): RetrievedChunk[] {
    return this.last;
  }

  formatRetrievedForPrompt(chunks: RetrievedChunk[]): string {
    return chunks.map((c, i) => `[#${i + 1}] [${c.chunk.filePath}:${c.chunk.startLine}-${c.chunk.endLine}]\n${c.chunk.text}`).join("\n\n");
  }

  formatCitations(chunks: RetrievedChunk[]): string {
    return Array.from(new Set(chunks.map((c) => `[${c.chunk.filePath}:${c.chunk.startLine}-${c.chunk.endLine}]`))).join(" ");
  }

  private async ensureProvider(): Promise<void> {
    const s = getSettings();
    const desiredKey = `ollama:${s.embeddingModel}`;
    if (this.providerReady && this.providerKey === desiredKey) return;
    const ollama = new OllamaEmbeddingProvider(this.clientFactory(), s.embeddingModel);
    try {
      await ollama.embed("health-check");
      this.provider = ollama;
      this.providerKey = desiredKey;
    } catch {
      this.provider = new LocalHashEmbeddingProvider();
      this.providerKey = "local-hash";
    }
    this.providerReady = true;
  }

  private async indexBinaryPath(): Promise<string> {
    await this.memory.initializeProjectMemory();
    return path.join(this.memory.ragDir(), "index.pkl");
  }

  private async indexMetaPath(): Promise<string> {
    await this.memory.initializeProjectMemory();
    return path.join(this.memory.ragDir(), "index.json");
  }

  private async loadIndex(): Promise<void> {
    const binaryPath = await this.indexBinaryPath();
    try {
      const raw = await fs.readFile(binaryPath);
      const parsed = deserialize(raw) as RagIndexData;
      if (parsed?.version === INDEX_VERSION && Array.isArray(parsed.chunks)) {
        this.data = parsed;
        return;
      }
    } catch {
      // fallback to legacy JSON format
    }

    const metaPath = await this.indexMetaPath();
    try {
      const raw = await fs.readFile(metaPath, "utf8");
      const parsed = JSON.parse(raw) as RagIndexData;
      if (parsed?.version === INDEX_VERSION && Array.isArray(parsed.chunks)) {
        this.data = parsed;
        return;
      }
    } catch {
      this.data = { version: INDEX_VERSION, updatedAt: new Date().toISOString(), chunks: [] };
    }
  }

  private async saveIndex(): Promise<void> {
    const binaryPath = await this.indexBinaryPath();
    const metaPath = await this.indexMetaPath();
    await fs.mkdir(path.dirname(binaryPath), { recursive: true });
    await fs.writeFile(binaryPath, serialize(this.data));
    const summary = {
      version: this.data.version,
      updatedAt: this.data.updatedAt,
      chunks: this.data.chunks.length,
      format: "binary-pkl"
    };
    await fs.writeFile(metaPath, JSON.stringify(summary, null, 2), "utf8");
  }
}
