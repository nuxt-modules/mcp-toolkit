---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

The `posthog()` observer now groups a conversation's calls into one PostHog session on stateless endpoints. When a client names its conversation in a tool call's `_meta` (Claude's `com.anthropic/session`, ChatGPT's `openai/session`, Codex's `sessionId`, VS Code's `vscode.conversationId`, Cursor's `gen_ai.conversation.id`), `$session_id` is a hash of that ID, the same keys PostHog's own MCP SDK reads. A key counts only from the client that defines it, recognized by its user agent or client name, and the raw ID is never sent. Before, every 2026-07-28 request got a session of its own.
