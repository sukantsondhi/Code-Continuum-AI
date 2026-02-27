# CodeContinuum AI - User Guide

CodeContinuum AI is a local-first VS Code extension using Ollama, persistent project memory, and retrieval context.

## Quick Start

1. Open your project folder in VS Code.
2. Run `CodeContinuum AI: Install Ollama (Windows)` if Ollama is not installed.
3. Run `CodeContinuum AI: Start Ollama`.
4. Open the CodeContinuum AI sidebar and pull `qwen2.5-coder:7b`.
5. Run `CodeContinuum AI: Index Workspace`.
6. Start chatting.

## Chat Workflow

- `Ask`: conversational coding support with persistent sessions
- For edits/refactors/tests, use chat code actions (`Apply -> file`, `Apply -> new`) or dedicated commands:
  - `CodeContinuum AI: Refactor Selection`
  - `CodeContinuum AI: Generate Tests for Selection`
  - `CodeContinuum AI: Fix Diagnostics`

## Context and Commands

- Context selector:
  - Model only
  - Model + RAG
  - Model + RAG + Memory
- Mentions:
  - `@file:path/to/file`
  - `@selection`
- Slash commands:
  - `/help`
  - `/index`
  - `/memory`
  - `/models`

## Attachments

Use the `+` button in chat composer to attach files and images.

- Text/code files are included as prompt context
- Image attachments are passed to multimodal-capable models
- Binary files are listed as metadata only

## Recommended Models (RTX 4050 6GB / 16GB RAM)

- `qwen2.5-coder:7b`
- `deepseek-coder:6.7b`
- `llama3.1:8b`

## Stored Data

Per workspace folder:

- `.codecontinuum-ai/memory.md`
- `.codecontinuum-ai/decisions.md`
- `.codecontinuum-ai/tasks.md`
- `.codecontinuum-ai/glossary.md`
- `.codecontinuum-ai/chat-history.json`
- `.codecontinuum-ai/rag/index.pkl` (embedding index)
- `.codecontinuum-ai/rag/index.json` (summary metadata)

## Privacy

- Local inference only (Ollama)
- No external cloud API keys required
- Telemetry disabled by default
