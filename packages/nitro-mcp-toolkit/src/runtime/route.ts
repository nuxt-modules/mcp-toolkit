/** `/admin/mcp` becomes `admin-mcp`: a module id segment and a server card name. */
export function slugify(route: string): string {
  return (
    route
      .replace(/^\//, '')
      .replace(/[^a-z0-9]+/gi, '-')
      .toLowerCase() || 'root'
  )
}
