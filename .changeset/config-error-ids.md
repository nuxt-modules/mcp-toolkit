---
'nitro-mcp-toolkit': minor
'@nuxtjs/mcp-toolkit': minor
---

Configuration errors now carry a stable id. Each message ends with a `Fix:` line and a link to its section of the errors reference, and the error has `id`, `fix` and `link` properties. Errors that were `TypeError` or `RangeError` are now plain `Error`s.
