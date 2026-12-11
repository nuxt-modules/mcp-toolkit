---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

With `model` on, the feedback tool now advertises the optional `llm_model` argument too, so feedback reports and PostHog's `$mcp_feedback` carry the agent's self-reported model. It still gets no `context` argument, and a model the client sends in `_meta` still wins.
