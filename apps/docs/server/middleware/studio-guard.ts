// nuxt-studio 1.8.2 (latest) fetches any URL given to its image proxy and serves the bytes from this origin,
// and only checks that a post-login redirect starts with one `/`. Studio's own media panel sends local paths only.
export default defineEventHandler((event) => {
  const { pathname } = getRequestURL(event)

  if (pathname.startsWith('/__nuxt_studio/ipx/')) {
    const id = decodeURIComponent(pathname.slice('/__nuxt_studio/ipx/'.length).split('/').slice(1).join('/'))
    if (id.includes(':')) {
      throw createError({ statusCode: 400, statusMessage: 'Only local media is served' })
    }
    setResponseHeader(event, 'content-security-policy', 'default-src \'none\'; style-src \'unsafe-inline\'; sandbox')
    return
  }

  if (pathname !== useRuntimeConfig(event).public.studio.route) return
  const { redirect } = getQuery(event)
  if (redirect) {
    // Studio stores `String(redirect)` and its callback decodes it once more before redirecting.
    const target = new URL(decodeURIComponent(String(redirect)), 'http://docs.invalid')
    if (target.origin !== 'http://docs.invalid') {
      throw createError({ statusCode: 400, statusMessage: 'Invalid redirect' })
    }
  }
})
