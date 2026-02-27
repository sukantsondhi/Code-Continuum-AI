import * as path from "path";

export interface TextChunk {
  startLine: number;
  endLine: number;
  text: string;
}

function isBoundary(line: string, ext: string): boolean {
  const t = line.trim();
  if (!t) return false;
  if (/^(export\s+)?(async\s+)?function\s+\w+/.test(t)) return true;
  if (/^(export\s+)?class\s+\w+/.test(t)) return true;
  if (/^interface\s+\w+/.test(t)) return true;
  if (/^def\s+\w+/.test(t)) return true;
  if (/^func\s+\w+/.test(t)) return true;
  if (ext === ".md" && /^#{1,4}\s+/.test(t)) return true;
  return false;
}

export function chunkText(content: string, filePath: string, maxChars = 1000, overlap = 160): TextChunk[] {
  const lines = content.split(/\r?\n/);
  const ext = path.extname(filePath).toLowerCase();
  const base: TextChunk[] = [];

  let start = 1;
  let current: string[] = [];
  const flush = (end: number) => {
    if (!current.length) return;
    base.push({ startLine: start, endLine: end, text: current.join("\n").trim() });
    current = [];
  };

  lines.forEach((line, i) => {
    const ln = i + 1;
    if (isBoundary(line, ext) && current.length) {
      flush(ln - 1);
      start = ln;
    }
    current.push(line);
  });
  flush(lines.length);

  const out: TextChunk[] = [];
  for (const segment of base.filter((c) => c.text)) {
    if (segment.text.length <= maxChars) {
      out.push(segment);
      continue;
    }

    const segLines = segment.text.split(/\r?\n/);
    let buf: string[] = [];
    let bufLen = 0;
    let offset = 0;

    const flushBuf = () => {
      if (!buf.length) return;
      const lineCount = buf.length;
      out.push({ startLine: segment.startLine + offset, endLine: segment.startLine + offset + lineCount - 1, text: buf.join("\n") });
      const keep = Math.max(1, Math.floor((overlap / Math.max(bufLen, 1)) * lineCount));
      const retained = buf.slice(Math.max(0, lineCount - keep));
      offset += lineCount - retained.length;
      buf = [...retained];
      bufLen = buf.join("\n").length;
    };

    for (const line of segLines) {
      const nextLen = bufLen + line.length + 1;
      if (nextLen > maxChars && buf.length) flushBuf();
      buf.push(line);
      bufLen += line.length + 1;
    }
    flushBuf();
  }

  return out.filter((c) => c.text.trim().length > 0);
}
