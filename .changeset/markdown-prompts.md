---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

Define a static prompt as a Markdown file: `server/mcp/prompts/<name>.md`.

The body after the frontmatter, without its surrounding blank lines, is returned by `prompts/get` as one `user` text message. Optional YAML frontmatter accepts only `name`, `title` and `description`; name and title default to the filename as they do for `.ts` prompts. The file is read at build time and bundled into the server, so it needs no filesystem at runtime, and dev servers pick up new, edited and deleted files. A file with invalid frontmatter, another field, an empty body, or the name of another prompt on the endpoint fails the build with `mcp.INVALID_PROMPT`.
