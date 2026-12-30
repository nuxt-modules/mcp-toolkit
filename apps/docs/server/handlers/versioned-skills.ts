import { queryCollection } from '@nuxt/content/server'

// `/<version>/.well-known/skills/index.json` and its files, in the same shape nuxt-agent-discovery serves
// the root `/.well-known/skills/` from this branch, so `npx skills add <site>/<version>` installs that version's skills.
export default defineEventHandler(async (event) => {
  const pathname = getRequestURL(event).pathname
  const version = getDocsVersion(pathname)!
  const path = pathname.slice(`/${version.slug}/.well-known/skills/`.length)
  const files = await queryCollection(event, version.skillsCollection).all()
  const fileOf = (item: typeof files[number]) => `${item.stem}.${item.extension}`

  if (path === 'index.json') {
    setHeader(event, 'Content-Type', 'application/json; charset=utf-8')
    return {
      skills: files.filter(item => item.stem.endsWith('/SKILL')).map((skill) => {
        const name = skill.stem.slice(0, -'/SKILL'.length)
        return {
          name: skill.name ?? name,
          description: skill.description,
          files: files.filter(item => item.stem.startsWith(`${name}/`)).map(item => fileOf(item).slice(name.length + 1))
            .sort((a, b) => a === 'SKILL.md' ? -1 : b === 'SKILL.md' ? 1 : a.localeCompare(b)),
        }
      }),
    }
  }

  const file = files.find(item => fileOf(item) === path)
  if (!file) {
    throw createError({ statusCode: 404, statusMessage: 'Not Found' })
  }
  setHeader(event, 'Content-Type', 'text/markdown; charset=utf-8')
  return file.rawbody
})
