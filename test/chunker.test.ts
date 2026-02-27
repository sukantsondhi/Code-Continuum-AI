import { describe, expect, it } from "vitest";
import { chunkText } from "../src/rag/chunker";

describe("chunking", () => {
  it("chunks around boundaries", () => {
    const content = `export function one() {\n  return 1;\n}\n\nexport function two() {\n  return 2;\n}`;
    const chunks = chunkText(content, "src/sample.ts", 120, 20);
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    expect(chunks[0].text).toContain("one");
    expect(chunks[1].text).toContain("two");
  });

  it("keeps line metadata", () => {
    const chunks = chunkText("# A\nline 2\nline 3\nline 4", "README.md", 20, 5);
    expect(chunks[0].startLine).toBeGreaterThan(0);
    expect(chunks[0].endLine).toBeGreaterThanOrEqual(chunks[0].startLine);
  });
});
