import { MODEL_CATALOG } from "../models/catalog";
import { DeviceProfile, RecommendedModel } from "../types";

export function maxVramGb(profile: DeviceProfile): number {
  return Math.max(0, ...profile.gpus.map((g) => g.vramBytes / (1024 ** 3)));
}

export function recommendContextWindow(profile: DeviceProfile): number {
  return maxVramGb(profile) >= 8 ? 8192 : 4096;
}

export function recommendModels(profile: DeviceProfile): RecommendedModel[] {
  const vram = maxVramGb(profile);
  const ramGb = profile.totalRamBytes / (1024 ** 3);
  return MODEL_CATALOG
    .filter((m) => !m.tags.includes("embedding"))
    .map((model) => {
      let warning: string | undefined;
      if (model.approxVramGbQ4 > vram + 0.3) {
        warning = `Likely GPU OOM on ${vram.toFixed(1)} GB VRAM.`;
      }
      if (model.tags.includes("14b") && ramGb < 24) {
        warning = warning ?? "14B model may run slowly with current RAM.";
      }
      return { model, warning };
    })
    .sort((a, b) => (a.warning ? 1 : 0) - (b.warning ? 1 : 0));
}
