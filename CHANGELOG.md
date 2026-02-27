# Changelog

## 0.1.19 - 2026-02-27

- Moved extension package artifacts to `artifacts/vsix/` and updated packaging script to always write there
- Added packaging helper script (`scripts/package-vsix.cjs`) and cleanup script for package artifacts
- Hardened mention file handling by blocking `@file:` paths outside the workspace root
- Improved citation appending logic so normal bracket usage in responses no longer suppresses citations
- Improved chat session durability by sanitizing/ordering persisted sessions and validating turn structure
- Excluded `out/`, `coverage/`, and `artifacts/` from workspace RAG indexing to reduce noisy retrieval
- Added chat webview accessibility polish: aria labels, live regions, and list/log semantics
- Added debounced persistence for streaming assistant tokens so partial output is less likely to be lost on abrupt close/reload
- Added new unit tests for session sanitization behavior
- Renamed project memory directory to `.codecontinuum-ai` with legacy `.project-ai` migration
- Synced `decisions.md`, `tasks.md`, and `glossary.md` updates from generated memory snapshots
- Improved streaming code rendering to preserve full code-card layout and action controls while generation is in progress
- Added formatted follow-up question chips in chat replies for one-click reuse in the prompt

## 0.1.18 - 2026-02-23

- Fixed final-response formatter misclassifying plain one-line text (for example `Indexed 2 file(s).`) as code
- Prevented completion-time code wrapping regressions that made post-stream output look worse than streaming output

## 0.1.17 - 2026-02-23

- Replaced remaining legacy namespace usage with `codeContinuumAI` across source, settings, docs, and manifest
- Fixed Ask-mode code rendering issue that leaked literal `tok-comment` HTML fragments into output
- Added dedicated `Embedding` model selector next to chat model selector with available embedding model options
- Added RAG index compact binary persistence (`.project-ai/rag/index.pkl`) with JSON summary metadata for reduced storage footprint
- Added automatic embedding provider refresh when embedding model setting changes

## 0.1.16 - 2026-02-23

- Fixed malformed Ask outputs by adding stronger backend normalization for dense one-line model responses before rendering
- Improved final renderer fallback for compact code responses so snippet cards/actions appear reliably
- Reduced false code-fence parsing for malformed markdown to keep README/text sections human-readable
- Added scrollable `/` and `@` autocomplete list with keyboard active-item auto-scroll

## 0.1.15 - 2026-02-23

- Removed remaining legacy branding references from runtime activation flow
- Standardized changelog language to CodeContinuum-first naming only
- Rebuilt and revalidated package/tests for this branding-only cleanup

## 0.1.14 - 2026-02-23

- Added startup conflict detection for legacy extension IDs with one-click disable + reload prompt
- Completed namespace isolation to avoid cross-extension command/view collisions permanently

## 0.1.13 - 2026-02-23

- Fixed hard extension conflicts by moving all command/view IDs to unique `codeContinuumAI.*` namespace
- Moved activity bar container and webview IDs to `codeContinuumAI` to prevent view/provider collisions
- Kept existing `codeContinuumAI.*` configuration keys for settings compatibility
- Preserved latest formatting fixes and code action cards under the new non-conflicting namespace

## 0.1.12 - 2026-02-23

- Hardened assistant formatting pipeline: backend now fences mixed prose+code outputs so code cards render consistently
- Improved code-likeness detection for short and one-line snippets
- Added webview support for both backtick and tilde fenced code blocks
- Added visible extension version badge in chat header for runtime verification

## 0.1.11 - 2026-02-23

- Fixed assistant output rendering fallback so unfenced code sections are detected and shown as rich code cards
- Restored snippet action controls (`Copy`, `Insert`, `Apply -> file`, `Apply -> new`) for unfenced and fenced outputs
- Added support for both triple-backtick and triple-tilde code fences in parser
- Improved streaming renderer to use unfenced-code detection when fences are missing

## 0.1.10 - 2026-02-23

- Added `Stop` button in chat composer to interrupt active model generation
- Implemented end-to-end cancellation for streaming requests via abortable Ollama chat calls
- Preserved partial output when stopped and appended a clear “Generation stopped by user” status
- Enabled collapsible “Model thinking” sections whenever `<think>` or fenced thinking blocks are present (not model-name gated)

## 0.1.9 - 2026-02-23

- Upgraded `Add files` workflow so attached text/image files are injected into Ask context for local RAG-style retrieval + vision messages
- Expanded slash command experience with richer suggestions: `/files`, `/device`, `/new`, `/clear`
- Expanded mention experience with richer suggestions and handling: `@activeFile`, `@workspace` (in addition to existing mentions)
- Added session delete action in the Sessions list that removes the session and prunes associated session-tagged memory interactions
- Tagged interaction logs with `sessionId` for future per-session memory cleanup
- Refined chat layout styling to use the full extension area with fewer boxed containers

## 0.1.8 - 2026-02-23

- Simplified chat to Ask-only by removing Edit/Agent mode selection from the chat UI
- Added persistent unsent draft prompt storage so chat box text restores after closing/reopening VS Code
- Removed edit/agent execution path from chat send flow to improve stability
- Kept Ask-mode snippet actions (`Copy`, `Insert`, `Apply -> file`, `Apply -> new`) unchanged

## 0.1.7 - 2026-02-22

- Fixed edit-review actions visibility by reserving explicit layout row for the Keep/Undo panel
- Added `Review` action to Keep/Undo card and wired red/green file diff review for tracked edits
- Added edit-mode retry flow when model returns invalid/non-applicable patch output, with in-chat retry notice
- Changed edit-mode success/failure chat responses to professional status text (no raw diff/code dump)
- Added automatic post-apply diff review tabs for multi-file edits (before/after comparison)
- Added collapsible reasoning panel for reasoning-model outputs (`<think>` / fenced thinking blocks)

## 0.1.6 - 2026-02-22

- Added progressive streaming renderer: partial code fences now render as syntax-highlighted code blocks while tokens arrive
- Added lightweight throttled stream updates to reduce UI lag during token bursts
- Kept final rich render behavior (copy/apply actions, citations, markdown formatting) when generation completes

## 0.1.5 - 2026-02-22

- Streamed assistant output immediately as plain text, then rendered full rich formatting after completion
- Persisted `Keep/Undo` decision state and tracked patch history across extension reloads
- Added durable `discard` handling for kept edits so pending decisions clear cleanly
- Improved unified diff parsing for markdown-fenced and prose-wrapped model outputs
- Added regression test for fenced/prose unified diff parsing

## 0.1.4 - 2026-02-22

- Fixed assistant code rendering for malformed/inline fenced markdown blocks
- Added fallback parsing for unclosed code fences so code still renders in snippet cards
- Improved composer toolbar alignment so `Add files` is aligned with mode/context/model controls

## 0.1.3 - 2026-02-22

- Added Copilot-style in-chat post-edit decision card with `Keep` and `Undo` actions
- Changed chat edit/agent flow to auto-apply generated unified diffs (no bottom-right apply prompt)
- Added tracked edit undo support in `PatchService` for chat-applied diffs
- Improved ask-mode response cleanup: unified diff responses now render as language-tagged code snippets
- Refined code snippet presentation with tab-like language headers and thinking indicator continuity

## 0.1.2 - 2026-02-22

- Improved chat responsiveness by showing final formatted responses instead of token-by-token partial text
- Added animated thinking indicator (three dots) in chat while model is generating
- Added backend response normalization so code-like outputs are wrapped as fenced snippets when needed
- Refined code block headers to show a language tag tab and apply actions with normalized language

## 0.1.1 - 2026-02-22

- Fixed chat answer formatting with markdown rendering and code block cards
- Added syntax-highlighted code blocks with `Copy`, `Insert`, `Apply -> file`, and `Apply -> new` actions
- Added clickable citation chips that open files at cited lines
- Restored visible `+ Add files` button for file/image attachments in chat
- Kept slash/mention autocomplete panel and orange composer outline in chat UI

## 0.1.0 - 2026-02-22

- Rebuilt extension with local Ollama workflows
- Added persistent session history across model switching
- Added project memory + local RAG
- Added Extension Info page command
- Added user/developer docs

