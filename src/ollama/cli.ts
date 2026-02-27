import { execFile } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { promisify } from "util";

const execFileAsync = promisify(execFile);

const CANDIDATES = [
  path.join(process.env.LOCALAPPDATA ?? "", "Programs", "Ollama", "ollama.exe"),
  path.join(process.env.ProgramFiles ?? "C:\\Program Files", "Ollama", "ollama.exe"),
  "C:\\Program Files\\Ollama\\ollama.exe"
];

export async function findOllamaExecutable(): Promise<string | undefined> {
  for (const c of CANDIDATES) {
    if (c && fs.existsSync(c)) {
      return c;
    }
  }
  try {
    const { stdout } = await execFileAsync("where.exe", ["ollama"], { windowsHide: true });
    const first = stdout.split(/\r?\n/).map((l) => l.trim()).find(Boolean);
    return first || undefined;
  } catch {
    return undefined;
  }
}

export async function runOllamaCommand(args: string[], timeout = 120000): Promise<{ stdout: string; stderr: string }> {
  const exe = await findOllamaExecutable();
  if (!exe) {
    throw new Error("Ollama executable not found.");
  }
  const { stdout, stderr } = await execFileAsync(exe, args, { windowsHide: true, timeout, maxBuffer: 1024 * 1024 * 8 });
  return { stdout, stderr };
}

export function tempInstallerPath(fileName: string): string {
  return path.join(os.tmpdir(), "codecontinuum-ai", fileName);
}

