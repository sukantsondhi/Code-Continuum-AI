import { describe, expect, it } from "vitest";
import { parseOllamaListOutput } from "../src/ollama/client";

describe("ollama list parser", () => {
  it("parses table output", () => {
    const raw = `NAME                     ID              SIZE      MODIFIED\nqwen2.5-coder:7b         abcdef123456    4.7 GB    2 days ago\nllama3.1:8b              1234abcd5678    4.9 GB    3 days ago`;
    const out = parseOllamaListOutput(raw);
    expect(out).toHaveLength(2);
    expect(out[0].name).toBe("qwen2.5-coder:7b");
    expect(out[1].size).toBe("4.9 GB");
  });
});
