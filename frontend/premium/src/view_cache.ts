// Lightweight session-scoped in-memory SWR cache for operational views.
// Never persists to storage; cleared automatically on every write, center change, or logout.

type Entry = { value: unknown; at: number }

const MAX_ENTRIES = 80
const TTL_MS = 120_000
const store = new Map<string, Entry>()

export function getCached<T>(key: string): T | undefined {
  const entry = store.get(key)
  if (!entry) return undefined
  if (Date.now() - entry.at > TTL_MS) {
    store.delete(key)
    return undefined
  }
  return entry.value as T
}

export function setCached<T>(key: string, value: T): void {
  if (store.has(key)) store.delete(key)
  store.set(key, { value, at: Date.now() })
  if (store.size > MAX_ENTRIES) {
    const oldest = store.keys().next().value
    if (oldest !== undefined) store.delete(oldest)
  }
}

export function invalidateViewCache(): void {
  store.clear()
}
