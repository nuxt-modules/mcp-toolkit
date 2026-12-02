// Read through `globalThis` so the core runtime needs no Node types, and edge runtimes without `process` read nothing.
function processEnv(): object | undefined {
  const runtime: unknown = Reflect.get(globalThis, 'process')
  if (typeof runtime !== 'object' || runtime === null || !('env' in runtime)) return undefined
  return typeof runtime.env === 'object' && runtime.env !== null ? runtime.env : undefined
}

export function envValue(names: readonly string[]): string | undefined {
  const env = processEnv()
  if (!env) return undefined

  for (const name of names) {
    const value: unknown = Reflect.get(env, name)
    if (typeof value === 'string' && value.trim() !== '') return value
  }
}
