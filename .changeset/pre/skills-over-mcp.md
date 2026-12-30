---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

Serve Agent Skills over MCP (SEP-2640, `io.modelcontextprotocol/skills`) on both engines.

Put each skill in its own directory under `server/mcp/skills/`, with a `SKILL.md` and any files it refers to. The folder is read at build time and bundled into the server, so it needs no filesystem at runtime; a skill that breaks the Agent Skills rules fails the build with `mcp.INVALID_SKILL`. To serve skills kept elsewhere in the repository, name their folders in the module options, such as `mcp: { skills: ['skills', '.agents/skills'] }`; they are inlined and watched the same way, after `server/mcp/skills/`.

For skills that depend on the caller, return them from `skills` in `defineMcpServer` or `createMcpHandler`:

```ts
export default defineMcpServer({
  skills: async (event) => {
    const org = await requireOrganization(event)
    return org.skills.map(skill => ({
      path: `${org.slug}/${skill.slug}`,
      files: { 'SKILL.md': skill.body },
    }))
  },
})
```

The toolkit serves `skills/list`, `skills/get`, `resources/directory/read`, `sha256` digests and cache fields to `2026-07-28` clients, and every skill file as a `skill://` resource on both revisions. Frontmatter is parsed with `yaml` (YAML 1.2's core schema), which keeps values such as dates as written. `SKILLS_EXTENSION` is exported.
