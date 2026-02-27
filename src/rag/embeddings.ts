import { createHash } from "crypto";
import { OllamaClient } from "../ollama/client";

export interface EmbeddingProvider {
  name: string;
  embed(input: string): Promise<number[]>;
}

function normalize(v: number[]): number[] {
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
  return n ? v.map((x) => x / n) : v;
}

export class LocalHashEmbeddingProvider implements EmbeddingProvider {
  name = "local-hash";
  constructor(private readonly dim = 256) {}

  async embed(input: string): Promise<number[]> {
    const vec = new Array<number>(this.dim).fill(0);
    const tokens = input.toLowerCase().match(/[a-z0-9_]+/g) ?? [];
    for (const tok of tokens) {
      const digest = createHash("sha256").update(tok).digest();
      const idx = digest.readUInt32BE(0) % this.dim;
      vec[idx] += 1;
    }
    return normalize(vec);
  }
}

export class OllamaEmbeddingProvider implements EmbeddingProvider {
  name: string;
  constructor(private readonly client: OllamaClient, private readonly model: string) {
    this.name = `ollama:${model}`;
  }

  async embed(input: string): Promise<number[]> {
    const out = await this.client.embedding(this.model, input);
    return normalize(out);
  }
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  let dot = 0;
  for (let i = 0; i < n; i += 1) dot += a[i] * b[i];
  return dot;
}
