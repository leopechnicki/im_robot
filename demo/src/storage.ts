/**
 * localStorage that never throws: private mode, disabled storage and quota
 * errors all fall back to "nothing stored". Every demo read/write goes here.
 */
export function readStore(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

export function writeStore(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    /* storage unavailable: keep the in-memory value only */
  }
}

export function readJson<T>(key: string, fallback: T, valid: (v: unknown) => v is T): T {
  const raw = readStore(key)
  if (raw === null) return fallback
  try {
    const parsed = JSON.parse(raw) as unknown
    return valid(parsed) ? parsed : fallback
  } catch {
    return fallback
  }
}
