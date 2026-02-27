import { ModelCatalogEntry } from "../types";

export const MODEL_CATALOG: ModelCatalogEntry[] = [
  {
    name: "qwen2.5-coder:7b",
    displayName: "Qwen2.5-Coder 7B",
    tags: ["coding", "small", "recommended-6gb"],
    strengths: ["code generation", "refactors", "tests"],
    approxVramGbQ4: 5.5,
    recommendedContext: 4096
  },
  {
    name: "deepseek-coder:6.7b",
    displayName: "DeepSeek-Coder 6.7B",
    tags: ["coding", "small", "recommended-6gb"],
    strengths: ["debugging", "completion", "edits"],
    approxVramGbQ4: 5.2,
    recommendedContext: 4096
  },
  {
    name: "llama3.1:8b",
    displayName: "Llama 3.1 8B",
    tags: ["general", "balanced"],
    strengths: ["reasoning", "documentation", "planning"],
    approxVramGbQ4: 6,
    recommendedContext: 4096
  },
  {
    name: "qwen2.5-coder:14b",
    displayName: "Qwen2.5-Coder 14B",
    tags: ["coding", "14b"],
    strengths: ["complex edits", "multi-file work"],
    approxVramGbQ4: 10,
    recommendedContext: 8192,
    note: "Higher quality, heavier GPU/RAM usage."
  },
  {
    name: "nomic-embed-text",
    displayName: "Nomic Embed Text",
    tags: ["embedding", "rag"],
    strengths: ["local embeddings"],
    approxVramGbQ4: 1,
    recommendedContext: 2048
  }
];
