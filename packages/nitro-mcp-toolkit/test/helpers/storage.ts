/** An in-memory store with the unstorage methods events and tasks read. */
export function memoryStorage() {
  const items = new Map<string, unknown>()
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: unknown) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
    getKeys: (base = '') => [...items.keys()].filter((key) => key.startsWith(base)),
  }
}
