# Development Notes (Internal)

This file is for maintainers and is intentionally excluded from VSIX packaging via `.vscodeignore`.
You can remove this file before publishing if desired.

## Architecture

- `src/extension.ts`: activation + command wiring
- `src/ollama/*`: installer, process manager, HTTP client, CLI helpers
- `src/device/*`: device profile detection + model recommendation
- `src/memory/*`: `.codecontinuum-ai` management + chat history persistence
- `src/rag/*`: chunking, embedding provider, index + retrieval
- `src/ui/*`: sidebar webviews
- `src/workflows/*`: assistant orchestration and prompts
- `src/diff/*`: unified patch parse/apply/preview

## Cross-Model Context Retention

The active chat session history is always sent as context with every request.
Switching `codeContinuumAI.activeModel` does not clear session turns.
Sessions are persisted in `.codecontinuum-ai/chat-history.json`.

## Build

- `npm install`
- `npm run lint`
- `npm run test`
- `npm run build`
- `npm run package`

Package artifacts are written to `artifacts/vsix/`.

## Release Checklist

1. Verify `.codecontinuum-ai/` is not bundled
2. Verify README and docs/USER_GUIDE are user-facing
3. Keep `docs/DEVELOPMENT.md` excluded or remove it
4. Publish with `vsce`

