// Browser storage may be unavailable or full. Keep the current page usable and
// retain failed writes in memory, including token removal during logout.
const fallback = new Map<string, string | null>()

export function safeStorageGetItem(key: string): string | null {
  if (fallback.has(key)) return fallback.get(key) ?? null
  try { return localStorage.getItem(key) } catch { return null }
}

export function safeStorageSetItem(key: string, value: string): void {
  try { localStorage.setItem(key, value); fallback.delete(key) }
  catch { fallback.set(key, value) }
}

export function safeStorageRemoveItem(key: string): void {
  try { localStorage.removeItem(key); fallback.delete(key) }
  catch { fallback.set(key, null) }
}
