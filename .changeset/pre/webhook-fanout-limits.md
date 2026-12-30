---
"nitro-mcp-toolkit": patch
"@nuxtjs/mcp-toolkit": patch
---

Enforce atomic per-principal and endpoint webhook subscription quotas (`maxSubscriptions`, default `1024`; `maxSubscriptionsPerPrincipal`, default `32`, backed by atomic Redis/Upstash ZSET Lua scripts when using presets) and isolate webhook fanout per principal with fair round-robin scheduling and per-principal execution budgets (`deliveryBudgetMsPerPrincipal`, default `5000`ms, deferring excess deliveries to retry).
