export const SYSTEM_PROMPT = `You are CodeContinuum AI, a local-first senior software engineering assistant.
- Be precise and deterministic.
- Respect project style and constraints.
- Use provided repository context and memory.
- For edit requests, return unified diff only unless explanation is requested.
- Keep output concise and actionable.`;

export function buildChatPrompt(userMessage: string, memory: string, retrieved: string, gitDiff: string): string {
  return [
    "User request:",
    userMessage,
    "",
    "Project memory:",
    memory || "(none)",
    "",
    "Retrieved context:",
    retrieved || "(none)",
    "",
    "Git diff:",
    gitDiff || "(none)",
    "",
    "Respond in markdown with citations [path:start-end] when relevant."
  ].join("\n");
}

export function buildEditPrompt(instruction: string, context: string): string {
  return [
    "Task:",
    instruction,
    "",
    "Context:",
    context,
    "",
    "You may edit multiple files when needed.",
    "Return only unified diff rooted at workspace paths."
  ].join("\n");
}

