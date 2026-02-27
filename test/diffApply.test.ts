import { describe, expect, it } from "vitest";
import { applyPatchToText, parseUnifiedDiff } from "../src/diff/unifiedDiff";

describe("diff apply", () => {
  it("applies simple patch", () => {
    const original = `function add(a, b) {\n  return a + b;\n}\n`;
    const diff = `diff --git a/src/math.ts b/src/math.ts\nindex 1111111..2222222 100644\n--- a/src/math.ts\n+++ b/src/math.ts\n@@ -1,3 +1,3 @@\n function add(a, b) {\n-  return a + b;\n+  return Number(a) + Number(b);\n }\n`;
    const parsed = parseUnifiedDiff(diff);
    const out = applyPatchToText(original, parsed[0]);
    expect(out).toContain("Number(a)");
  });

  it("parses diff wrapped in markdown fence and prose", () => {
    const original = `function add(a, b) {\n  return a + b;\n}\n`;
    const response = [
      "I updated the implementation:",
      "```diff",
      "diff --git a/src/math.ts b/src/math.ts",
      "index 1111111..2222222 100644",
      "--- a/src/math.ts",
      "+++ b/src/math.ts",
      "@@ -1,3 +1,3 @@",
      " function add(a, b) {",
      "-  return a + b;",
      "+  return Number(a) + Number(b);",
      " }",
      "```"
    ].join("\n");

    const parsed = parseUnifiedDiff(response);
    expect(parsed.length).toBeGreaterThan(0);
    const out = applyPatchToText(original, parsed[0]);
    expect(out).toContain("Number(a)");
  });
});
