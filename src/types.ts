export interface OllamaModel {
  name: string;
  id?: string;
  size?: string;
  modified?: string;
}

export interface DeviceGpu {
  name: string;
  vramBytes: number;
}

export interface DeviceProfile {
  totalRamBytes: number;
  cpuModel: string;
  gpus: DeviceGpu[];
  detectedAt: string;
}

export interface ModelCatalogEntry {
  name: string;
  displayName: string;
  tags: string[];
  strengths: string[];
  approxVramGbQ4: number;
  recommendedContext: number;
  note?: string;
}

export interface RecommendedModel {
  model: ModelCatalogEntry;
  warning?: string;
}

export type ChatMode = "ask" | "edit" | "agent";
export type ContextMode = "model-only" | "model-rag" | "model-rag-memory";

export interface ChatAttachment {
  id: string;
  name: string;
  kind: "text" | "image" | "binary";
  mimeType: string;
  textContent?: string;
  imageBase64?: string;
  sizeBytes: number;
}

export interface ChatTurn {
  id: string;
  role: "user" | "assistant";
  content: string;
}

export interface ChatSession {
  id: string;
  title: string;
  turns: ChatTurn[];
  createdAt: number;
  updatedAt: number;
}

export interface RagChunk {
  id: string;
  filePath: string;
  startLine: number;
  endLine: number;
  text: string;
  hash: string;
  embedding: number[];
}

export interface RetrievedChunk {
  chunk: RagChunk;
  score: number;
}

export interface RagIndexData {
  version: number;
  updatedAt: string;
  chunks: RagChunk[];
}
