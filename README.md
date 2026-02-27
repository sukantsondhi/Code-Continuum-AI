# CodeContinuum AI (VS Code Extension)

(Work in progress)

CodeContinuum AI is a local-first AI workspace for long-term software development.
It goes beyond one-off local code generation by preserving per-project memory, prompt/session history, and retrieval context across model changes.

![Chat Placeholder](media/screenshot-chat.png)
![Models Placeholder](media/screenshot-models.png)

## Core Experience

- Copilot-like chat panel with persistent sessions
- Ask-first composer with command-assisted edit workflows
- Attach files and images directly in chat
- Mentions and slash commands:
  - `@file:path/to/file`
  - `@selection`
  - `/help`, `/index`, `/memory`, `/models`
- Model switch continuity: session context is preserved even if active model changes mid-session

## Features

- Ollama lifecycle and model management
- Device profiling (RAM/CPU/GPU VRAM) + model recommendations
- Persistent per-workspace history in `.codecontinuum-ai/chat-history.json`
- Per-project memory files (`memory.md`, `decisions.md`, `tasks.md`, `glossary.md`)
- Local RAG indexing/retrieval with citations
- Unified diff preview/apply workflows
- Extension Info command page for marketplace-style overview

## Commands

- `CodeContinuum AI: Install Ollama (Windows)`
- `CodeContinuum AI: Start Ollama`
- `CodeContinuum AI: Stop Ollama`
- `CodeContinuum AI: Check Ollama Status`
- `CodeContinuum AI: List Installed Models`
- `CodeContinuum AI: Browse/Download Recommended Models`
- `CodeContinuum AI: Pull Model...`
- `CodeContinuum AI: Remove Model...`
- `CodeContinuum AI: Refresh Device Profile`
- `CodeContinuum AI: Chat`
- `CodeContinuum AI: Explain Selection`
- `CodeContinuum AI: Refactor Selection`
- `CodeContinuum AI: Generate Tests for Selection`
- `CodeContinuum AI: Fix Diagnostics`
- `CodeContinuum AI: Create File from Prompt`
- `CodeContinuum AI: Apply Patch`
- `CodeContinuum AI: Initialize Project Memory`
- `CodeContinuum AI: Open Project Memory`
- `CodeContinuum AI: Update Memory Now`
- `CodeContinuum AI: Index Workspace`
- `CodeContinuum AI: Show Retrieved Context`
- `CodeContinuum AI: Open Extension Info`

## Default Settings

```json
{
  "codeContinuumAI.ollamaHost": "127.0.0.1",
  "codeContinuumAI.ollamaPort": 11434,
  "codeContinuumAI.activeModel": "qwen2.5-coder:7b",
  "codeContinuumAI.embeddingModel": "nomic-embed-text",
  "codeContinuumAI.contextWindow": 4096,
  "codeContinuumAI.maxRetrievedChunks": 8,
  "codeContinuumAI.autoUpdateMemory": true,
  "codeContinuumAI.safeMode": false,
  "codeContinuumAI.telemetryEnabled": false
}
```

## Build and Run

1. `npm install`
2. `npm run build`
3. Press `F5` in VS Code (Extension Development Host)

## Package and Publish

1. `npm install`
2. `npm run lint`
3. `npm run test`
4. `npm run build`
5. `npm run package`

This creates a `.vsix` package in `artifacts/vsix/`.
Each `npm run package` automatically increments the patch version.

Publish:

1. `npx vsce login <publisher>`
2. `npx vsce publish`

## Docs

- User docs: `docs/USER_GUIDE.md`
- Development docs: `docs/DEVELOPMENT.md` (excluded from VSIX by `.vscodeignore`)

## Privacy

- Local inference only (Ollama)
- No paid cloud API required
- Telemetry off by default

## Known Windows Limitations

- Installer checksum endpoint may be unavailable; fallback validates source + size.
- Process management uses detached `ollama serve` + PID/taskkill heuristics.
- Local binary vector index is optimized for small/medium repos (v1).
- Chat supports inline code actions and patch workflows; shell-level arbitrary execution remains disabled for safety.

## Future macOS/Linux Support

- Add OS-specific installer and process management in `src/ollama/`
- Add platform-specific device profiling in `src/device/profile.ts`
- Reuse current UI, memory, and RAG layers

## License

MIT

## Author

Sukant Sondhi (Author and Developer)
