import { execFile } from "child_process";
import * as crypto from "crypto";
import * as fs from "fs";
import { mkdir, stat } from "fs/promises";
import * as path from "path";
import { Readable } from "stream";
import { pipeline } from "stream/promises";
import * as vscode from "vscode";
import { Logger } from "../logging";
import { findOllamaExecutable, runOllamaCommand, tempInstallerPath } from "./cli";
import {
  OLLAMA_WINDOWS_INSTALLER_CHECKSUM_URL,
  OLLAMA_WINDOWS_INSTALLER_URL,
  OLLAMA_WINDOWS_MIN_INSTALLER_SIZE_BYTES
} from "./constants";

async function fetchText(url: string): Promise<string | undefined> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return undefined;
    return (await res.text()).trim();
  } catch {
    return undefined;
  }
}

async function fileSha256(filePath: string): Promise<string> {
  const hash = crypto.createHash("sha256");
  await pipeline(fs.createReadStream(filePath), async function* (source) {
    for await (const chunk of source) {
      hash.update(chunk);
      yield chunk;
    }
  });
  return hash.digest("hex");
}

export class OllamaInstaller {
  constructor(private readonly logger: Logger) {}

  async installWindowsInteractive(): Promise<boolean> {
    if (await findOllamaExecutable()) {
      vscode.window.showInformationMessage("Ollama is already installed.");
      return true;
    }

    const consent = await vscode.window.showInformationMessage(
      "Download and run official Ollama Windows installer with UAC prompt?",
      "Install",
      "Cancel"
    );
    if (consent !== "Install") {
      return false;
    }

    const target = tempInstallerPath("OllamaSetup.exe");
    await mkdir(path.dirname(target), { recursive: true });

    const res = await fetch(OLLAMA_WINDOWS_INSTALLER_URL, { signal: AbortSignal.timeout(60_000) });
    if (!res.ok || !res.body) {
      throw new Error(`Failed to download installer: ${res.statusText}`);
    }
    await pipeline(Readable.fromWeb(res.body as any), fs.createWriteStream(target));

    const info = await stat(target);
    if (info.size < OLLAMA_WINDOWS_MIN_INSTALLER_SIZE_BYTES) {
      throw new Error("Installer file size is too small.");
    }

    const checksum = await fetchText(OLLAMA_WINDOWS_INSTALLER_CHECKSUM_URL);
    if (checksum) {
      const expected = checksum.split(/\s+/)[0]?.toLowerCase();
      const actual = (await fileSha256(target)).toLowerCase();
      if (!expected || expected !== actual) {
        throw new Error("Installer checksum mismatch.");
      }
    } else {
      vscode.window.showWarningMessage("Checksum endpoint unavailable; validated HTTPS source + file size only.");
    }

    const escaped = target.replace(/'/g, "''");
    await new Promise<void>((resolve, reject) => {
      execFile(
        "powershell.exe",
        ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", `Start-Process -FilePath '${escaped}' -Verb RunAs -Wait`],
        { windowsHide: true },
        (error) => {
          if (error) reject(error); else resolve();
        }
      );
    });

    if (!await findOllamaExecutable()) {
      throw new Error("Install completed but ollama executable not found.");
    }

    const ver = await runOllamaCommand(["--version"], 8000);
    this.logger.info(`Ollama installed: ${ver.stdout.trim()}`);
    vscode.window.showInformationMessage(`Ollama installed: ${ver.stdout.trim()}`);
    return true;
  }
}
