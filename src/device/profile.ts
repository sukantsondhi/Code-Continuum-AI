import { execFile } from "child_process";
import { promisify } from "util";
import { DeviceGpu, DeviceProfile } from "../types";

const execFileAsync = promisify(execFile);

function parseRam(value: unknown): number {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : 0;
  }
  if (typeof value === "string") {
    const n = Number.parseInt(value.replace(/[^\d]/g, ""), 10);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

export function parseWmicVideoControllerOutput(output: string): DeviceGpu[] {
  const lines = output.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const rows = lines[0]?.toLowerCase().includes("name") ? lines.slice(1) : lines;
  return rows.map((row) => {
    const idx = row.lastIndexOf(" ");
    if (idx < 0) {
      return { name: row, vramBytes: 0 };
    }
    return { name: row.slice(0, idx).trim(), vramBytes: parseRam(row.slice(idx + 1)) };
  });
}

export function parseWmicTotalMemoryOutput(output: string): number {
  const match = output.match(/(\d{8,})/);
  return match ? Number.parseInt(match[1], 10) : 0;
}

export function parseWmicCpuOutput(output: string): string {
  const lines = output.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return lines[0]?.toLowerCase() === "name" ? lines.slice(1).join(" ") : (lines[0] ?? "Unknown CPU");
}

async function ps(cmd: string): Promise<string> {
  const { stdout } = await execFileAsync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", cmd], {
    windowsHide: true,
    maxBuffer: 1024 * 1024 * 4
  });
  return stdout.trim();
}

function parseGpuJson(raw: string): DeviceGpu[] {
  try {
    const data = JSON.parse(raw) as any;
    const arr = Array.isArray(data) ? data : [data];
    return arr.map((g) => ({ name: String(g?.Name ?? "Unknown GPU"), vramBytes: parseRam(g?.AdapterRAM) }));
  } catch {
    return parseWmicVideoControllerOutput(raw);
  }
}

function parseRamJson(raw: string): number {
  try {
    return parseRam(JSON.parse(raw));
  } catch {
    return parseWmicTotalMemoryOutput(raw);
  }
}

function parseCpuJson(raw: string): string {
  try {
    const data = JSON.parse(raw) as any;
    if (Array.isArray(data)) {
      return String(data[0]?.Name ?? "Unknown CPU");
    }
    return String(data?.Name ?? "Unknown CPU");
  } catch {
    return parseWmicCpuOutput(raw);
  }
}

export async function detectDeviceProfile(): Promise<DeviceProfile> {
  const [gpuRaw, ramRaw, cpuRaw] = await Promise.all([
    ps("Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM | ConvertTo-Json -Compress"),
    ps("(Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory | ConvertTo-Json -Compress"),
    ps("Get-CimInstance Win32_Processor | Select-Object -First 1 Name | ConvertTo-Json -Compress")
  ]);

  return {
    totalRamBytes: parseRamJson(ramRaw),
    cpuModel: parseCpuJson(cpuRaw),
    gpus: parseGpuJson(gpuRaw),
    detectedAt: new Date().toISOString()
  };
}
