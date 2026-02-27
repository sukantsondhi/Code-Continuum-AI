import * as vscode from "vscode";

export const CONFIG_ROOT = "codeContinuumAI";

export interface CodeContinuumAISettings {
  ollamaHost: string;
  ollamaPort: number;
  activeModel: string;
  embeddingModel: string;
  contextWindow: number;
  maxRetrievedChunks: number;
  autoUpdateMemory: boolean;
  safeMode: boolean;
  telemetryEnabled: boolean;
}

export function getSettings(): CodeContinuumAISettings {
  const config = vscode.workspace.getConfiguration(CONFIG_ROOT);
  return {
    ollamaHost: config.get<string>("ollamaHost", "127.0.0.1"),
    ollamaPort: config.get<number>("ollamaPort", 11434),
    activeModel: config.get<string>("activeModel", "qwen2.5-coder:7b"),
    embeddingModel: config.get<string>("embeddingModel", "nomic-embed-text"),
    contextWindow: config.get<number>("contextWindow", 4096),
    maxRetrievedChunks: config.get<number>("maxRetrievedChunks", 8),
    autoUpdateMemory: config.get<boolean>("autoUpdateMemory", true),
    safeMode: config.get<boolean>("safeMode", false),
    telemetryEnabled: config.get<boolean>("telemetryEnabled", false)
  };
}

export async function updateSetting<K extends keyof CodeContinuumAISettings>(
  key: K,
  value: CodeContinuumAISettings[K],
  target: vscode.ConfigurationTarget = vscode.ConfigurationTarget.Workspace
): Promise<void> {
  await vscode.workspace.getConfiguration(CONFIG_ROOT).update(key, value, target);
}

