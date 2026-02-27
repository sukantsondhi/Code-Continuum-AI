import { describe, expect, it } from "vitest";
import { parseWmicCpuOutput, parseWmicTotalMemoryOutput, parseWmicVideoControllerOutput } from "../src/device/profile";

describe("device parsers", () => {
  it("parses gpu output", () => {
    const raw = `Name                                   AdapterRAM\nNVIDIA GeForce RTX 4050 Laptop GPU    6442450944\nIntel UHD Graphics                    1073741824`;
    const out = parseWmicVideoControllerOutput(raw);
    expect(out).toHaveLength(2);
    expect(out[0].name).toContain("RTX 4050");
    expect(out[0].vramBytes).toBe(6442450944);
  });

  it("parses memory", () => {
    const raw = `TotalPhysicalMemory\n17077792768`;
    expect(parseWmicTotalMemoryOutput(raw)).toBe(17077792768);
  });

  it("parses cpu", () => {
    const raw = `Name\nAMD Ryzen 7 7840HS`;
    expect(parseWmicCpuOutput(raw)).toBe("AMD Ryzen 7 7840HS");
  });
});
