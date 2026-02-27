import { OllamaModel } from "../types";
import { DEFAULT_OLLAMA_HOST, DEFAULT_OLLAMA_PORT } from "./constants";
import { runOllamaCommand } from "./cli";

export interface OllamaChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
  images?: string[];
}

export function parseOllamaListOutput(output: string): OllamaModel[] {
  const lines = output.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const rows = lines[0]?.toLowerCase().includes("name") ? lines.slice(1) : lines;
  return rows
    .map((line) => line.split(/\s{2,}/).map((x) => x.trim()).filter(Boolean))
    .filter((cols) => cols.length > 0)
    .map(([name, id, size, modified]) => ({ name, id, size, modified }));
}

async function parseJsonLines(response: Response, onObject: (obj: any) => void): Promise<void> {
  if (!response.body) return;
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of response.body as any as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(chunk, { stream: true });
    let idx = buffer.indexOf("\n");
    while (idx >= 0) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (line) {
        try { onObject(JSON.parse(line)); } catch {}
      }
      idx = buffer.indexOf("\n");
    }
  }
  const tail = buffer.trim();
  if (tail) {
    try { onObject(JSON.parse(tail)); } catch {}
  }
}

export class OllamaClient {
  baseUrl: string;

  constructor(host = DEFAULT_OLLAMA_HOST, port = DEFAULT_OLLAMA_PORT) {
    this.baseUrl = `http://${host}:${port}`;
  }

  refreshFromSettings(host = DEFAULT_OLLAMA_HOST, port = DEFAULT_OLLAMA_PORT): void {
    this.baseUrl = `http://${host}:${port}`;
  }

  async isRunning(): Promise<boolean> {
    try {
      const res = await fetch(`${this.baseUrl}/api/tags`, { signal: AbortSignal.timeout(2500) });
      return res.ok;
    } catch {
      return false;
    }
  }

  async version(): Promise<string> {
    try {
      const { stdout } = await runOllamaCommand(["--version"], 8000);
      return stdout.trim();
    } catch {
      const res = await fetch(`${this.baseUrl}/api/version`, { signal: AbortSignal.timeout(3000) });
      if (!res.ok) throw new Error("version unavailable");
      const data = await res.json() as { version?: string };
      return data.version ?? "unknown";
    }
  }

  async listInstalledModels(): Promise<OllamaModel[]> {
    try {
      const { stdout } = await runOllamaCommand(["list"], 20000);
      return parseOllamaListOutput(stdout);
    } catch {
      const res = await fetch(`${this.baseUrl}/api/tags`);
      if (!res.ok) throw new Error("Unable to list models.");
      const data = await res.json() as { models?: Array<{ name: string; size?: number; modified_at?: string }> };
      return (data.models ?? []).map((m) => ({
        name: m.name,
        size: m.size ? `${(m.size / (1024 ** 3)).toFixed(2)} GB` : undefined,
        modified: m.modified_at
      }));
    }
  }

  async pullModel(name: string, onProgress: (msg: string) => void): Promise<void> {
    const res = await fetch(`${this.baseUrl}/api/pull`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, stream: true })
    });
    if (!res.ok) throw new Error(`Pull failed: ${res.statusText}`);
    await parseJsonLines(res, (obj) => {
      const text = [obj.status, obj.completed && obj.total ? `${obj.completed}/${obj.total}` : ""].filter(Boolean).join(" ");
      if (text) onProgress(text);
    });
  }

  async removeModel(name: string): Promise<void> {
    const res = await fetch(`${this.baseUrl}/api/delete`, {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name })
    });
    if (!res.ok) throw new Error(`Remove failed: ${res.statusText}`);
  }

  async generate(model: string, prompt: string, options: { num_ctx?: number } = {}): Promise<string> {
    const res = await fetch(`${this.baseUrl}/api/generate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model, prompt, options, stream: false })
    });
    if (!res.ok) throw new Error(`Generate failed: ${res.statusText}`);
    const data = await res.json() as { response?: string };
    return data.response ?? "";
  }

  async chatStream(
    model: string,
    messages: OllamaChatMessage[],
    options: { num_ctx?: number },
    onToken: (t: string) => void,
    signal?: AbortSignal
  ): Promise<string> {
    const res = await fetch(`${this.baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model, messages, options, stream: true }),
      signal
    });
    if (!res.ok) throw new Error(`Chat failed: ${res.statusText}`);

    let out = "";
    await parseJsonLines(res, (obj) => {
      const token = obj?.message?.content;
      if (typeof token === "string") {
        out += token;
        onToken(token);
      }
    });
    return out;
  }

  async embedding(model: string, input: string): Promise<number[]> {
    const res = await fetch(`${this.baseUrl}/api/embeddings`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model, prompt: input })
    });
    if (!res.ok) throw new Error(`Embedding failed: ${res.status}`);
    const data = await res.json() as { embedding?: number[] };
    if (!Array.isArray(data.embedding)) throw new Error("Missing embedding");
    return data.embedding;
  }
}
