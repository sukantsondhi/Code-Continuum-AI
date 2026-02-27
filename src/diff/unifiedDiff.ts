import { applyPatch, parsePatch, ParsedDiff } from "diff";

export function parseUnifiedDiff(text: string): ParsedDiff[] {
  const input = String(text ?? "");
  const candidates = buildCandidates(input);
  for (const candidate of candidates) {
    const parsed = safeParse(candidate);
    if (parsed.length) return parsed;
  }
  return [];
}

export function normalizePatchPath(fileName: string | undefined): string {
  if (!fileName) return "";
  return fileName.replace(/^a\//, "").replace(/^b\//, "").replace(/\\/g, "/");
}

export function applyPatchToText(original: string, patch: ParsedDiff): string | undefined {
  const out = applyPatch(original, patch, { fuzzFactor: 0 });
  return out === false ? undefined : out;
}

export function isNewFilePatch(patch: ParsedDiff): boolean {
  return patch.oldFileName === "/dev/null";
}

function safeParse(text: string): ParsedDiff[] {
  try {
    return parsePatch(text);
  } catch {
    return [];
  }
}

function buildCandidates(text: string): string[] {
  const candidates: string[] = [];
  const seen = new Set<string>();
  const push = (value: string) => {
    const v = value.trim();
    if (!v || seen.has(v)) return;
    seen.add(v);
    candidates.push(v);
  };

  push(text);

  // Typical markdown wrapper: ```diff ... ```
  const fenceRegex = /```(?:diff|patch)?\s*([\s\S]*?)```/gi;
  for (const match of text.matchAll(fenceRegex)) {
    const body = match[1]?.trim();
    if (body) push(body);
  }

  // Trim assistant prose before first diff header.
  const gitIdx = text.indexOf("diff --git ");
  if (gitIdx >= 0) {
    push(text.slice(gitIdx));
  }

  // Alternate unified diff style without diff --git line.
  const unifiedIdx = text.search(/^---\s+/m);
  if (unifiedIdx >= 0) {
    push(text.slice(unifiedIdx));
  }

  return candidates;
}
