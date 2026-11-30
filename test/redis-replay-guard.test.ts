import { describe, it, expect, beforeEach, vi } from 'vitest'
import { RedisReplayStore } from '../src/server/redis-replay-guard'
import type { RedisLike } from '../src/server/redis-replay-guard'

// ---------------------------------------------------------------------------
// Mock Redis client
// ---------------------------------------------------------------------------

/** Redis glob -> RegExp (`*`, `?`, `[...]`, `\x` escapes), enough to check SCAN MATCH patterns. */
function globToRegExp(glob: string): RegExp {
  let re = ''
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]
    if (c === '\\') re += glob[++i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    else if (c === '*') re += '.*'
    else if (c === '?') re += '.'
    else if (c === '[') {
      const end = glob.indexOf(']', i + 1)
      re += `[${glob.slice(i + 1, end)}]`
      i = end
    } else re += c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${re}$`)
}

/**
 * Fake Redis. SCAN walks the WHOLE keyspace `pageSize` keys at a time and applies MATCH to
 * each page afterwards, like real Redis: a page can be empty while the cursor is not yet '0'.
 */
function createMockRedis(pageSize = 2): RedisLike & {
  _store: Map<string, { value: string; expiresAt: number }>
  _scanCalls: Array<{ cursor: string; pattern: string; count: number }>
  _delCalls: string[][]
} {
  const scanCalls: Array<{ cursor: string; pattern: string; count: number }> = []
  const delCalls: string[][] = []
  const cursors = new Map<string, string>()
  let cursorSeq = 0
  const store = new Map<string, { value: string; expiresAt: number }>()

  const now = () => Date.now()

  const isExpired = (key: string): boolean => {
    const entry = store.get(key)
    if (!entry) return true
    return entry.expiresAt > 0 && now() > entry.expiresAt
  }

  const live = (key: string) => (!isExpired(key) ? store.get(key) : undefined)

  return {
    _store: store,
    _scanCalls: scanCalls,
    _delCalls: delCalls,

    async set(key, value, _expiryMode, time, setMode) {
      // Clean up expired entry before NX check
      if (isExpired(key)) store.delete(key)

      if (setMode === 'NX' && store.has(key)) {
        return null
      }
      store.set(key, { value, expiresAt: now() + time * 1000 })
      return 'OK'
    },

    async exists(key) {
      return live(key) !== undefined ? 1 : 0
    },

    async del(...keys) {
      delCalls.push(keys)
      let n = 0
      for (const k of keys) if (store.delete(k)) n++
      return n
    },

    async scan(cursor, _matchOption, pattern, _countOption, count) {
      scanCalls.push({ cursor: String(cursor), pattern, count })
      // The cursor resumes after the last key it returned, so deleting keys mid-walk does not
      // skip any (real SCAN guarantees keys present for the whole walk are returned).
      const after = cursor === '0' || cursor === 0 ? undefined : cursors.get(String(cursor))
      const rest = Array.from(store.keys())
        .sort()
        .filter((k) => after === undefined || k > after)
      const page = rest.slice(0, pageSize)
      let next = '0'
      if (rest.length > pageSize) {
        next = String(++cursorSeq)
        cursors.set(next, page[page.length - 1])
      }
      const re = globToRegExp(pattern)
      return [next, page.filter((k) => re.test(k) && !isExpired(k))]
    },
  }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('RedisReplayStore', () => {
  let redis: ReturnType<typeof createMockRedis>
  let store: RedisReplayStore

  beforeEach(() => {
    redis = createMockRedis()
    store = new RedisReplayStore(redis, { ttlMs: 300_000 })
  })

  describe('markUsedAsync', () => {
    it('returns true on first use of a challenge ID', async () => {
      const result = await store.markUsedAsync('challenge-abc')
      expect(result).toBe(true)
    })

    it('returns false on second use of the same challenge ID (replay)', async () => {
      await store.markUsedAsync('challenge-abc')
      const result = await store.markUsedAsync('challenge-abc')
      expect(result).toBe(false)
    })

    it('allows different challenge IDs independently', async () => {
      expect(await store.markUsedAsync('challenge-1')).toBe(true)
      expect(await store.markUsedAsync('challenge-2')).toBe(true)
      expect(await store.markUsedAsync('challenge-3')).toBe(true)
    })

    it('rejects the same ID even after other IDs are added', async () => {
      await store.markUsedAsync('challenge-1')
      await store.markUsedAsync('challenge-2')
      expect(await store.markUsedAsync('challenge-1')).toBe(false)
    })

    it('allows re-use of a challenge ID after TTL expiry', async () => {
      const start = Date.now()
      vi.setSystemTime(start)

      const shortStore = new RedisReplayStore(redis, { ttlMs: 1_000 })
      await shortStore.markUsedAsync('challenge-ttl')

      // Advance past the TTL
      vi.setSystemTime(start + 2_000)

      // Should be allowed again since TTL expired
      expect(await shortStore.markUsedAsync('challenge-ttl')).toBe(true)

      vi.useRealTimers()
    })
  })

  describe('isUsedAsync', () => {
    it('returns false for an unseen challenge ID', async () => {
      expect(await store.isUsedAsync('unknown-challenge')).toBe(false)
    })

    it('returns true after a challenge ID is marked used', async () => {
      await store.markUsedAsync('challenge-xyz')
      expect(await store.isUsedAsync('challenge-xyz')).toBe(true)
    })

    it('does not mark the ID as used (read-only)', async () => {
      await store.isUsedAsync('challenge-readonly')
      // After isUsedAsync, should still be markable
      expect(await store.markUsedAsync('challenge-readonly')).toBe(true)
    })

    it('returns false after TTL expiry', async () => {
      // Use vi.setSystemTime to control Date.now() in both the mock and the store
      const start = Date.now()
      vi.setSystemTime(start)

      const shortStore = new RedisReplayStore(redis, { ttlMs: 500 })
      await shortStore.markUsedAsync('challenge-expiry')
      expect(await shortStore.isUsedAsync('challenge-expiry')).toBe(true)

      // Advance system time well past the TTL (ttlMs=500 -> 1s Redis TTL)
      vi.setSystemTime(start + 2_000)

      expect(await shortStore.isUsedAsync('challenge-expiry')).toBe(false)

      vi.useRealTimers()
    })
  })

  describe('deleteAsync', () => {
    it('removes a specific challenge ID', async () => {
      await store.markUsedAsync('challenge-delete')
      expect(await store.isUsedAsync('challenge-delete')).toBe(true)

      await store.deleteAsync('challenge-delete')
      expect(await store.isUsedAsync('challenge-delete')).toBe(false)
    })

    it('allows re-use after deletion', async () => {
      await store.markUsedAsync('challenge-del')
      await store.deleteAsync('challenge-del')
      expect(await store.markUsedAsync('challenge-del')).toBe(true)
    })

    it('is a no-op for non-existent IDs', async () => {
      // Should not throw
      await expect(store.deleteAsync('nonexistent')).resolves.toBeUndefined()
    })
  })

  describe('resetAsync', () => {
    it('removes all tracked challenge IDs', async () => {
      await store.markUsedAsync('c1')
      await store.markUsedAsync('c2')
      await store.markUsedAsync('c3')

      await store.resetAsync()

      expect(await store.isUsedAsync('c1')).toBe(false)
      expect(await store.isUsedAsync('c2')).toBe(false)
      expect(await store.isUsedAsync('c3')).toBe(false)
    })

    it('allows re-use of all IDs after reset', async () => {
      await store.markUsedAsync('challenge-reset')
      await store.resetAsync()
      expect(await store.markUsedAsync('challenge-reset')).toBe(true)
    })

    it('does not affect entries from a different prefix', async () => {
      const otherStore = new RedisReplayStore(redis, { keyPrefix: 'other:' })
      await otherStore.markUsedAsync('shared-id')

      await store.resetAsync() // Only resets 'imrobot:replay:' prefix

      expect(await otherStore.isUsedAsync('shared-id')).toBe(true)
    })

    it('uses SCAN, never KEYS', () => {
      expect('keys' in redis).toBe(false)
    })

    it('follows the cursor over several SCAN pages and deletes each page in one DEL', async () => {
      const ids = Array.from({ length: 7 }, (_, i) => `page-${i}`)
      for (const id of ids) await store.markUsedAsync(id)

      await store.resetAsync()

      for (const id of ids) expect(await store.isUsedAsync(id)).toBe(false)
      expect(redis._store.size).toBe(0)
      // 7 keys, 2 per page -> 4 pages; the walk starts at '0' and stops when '0' comes back
      expect(redis._scanCalls.map((c) => c.cursor)).toEqual(['0', '1', '2', '3'])
      expect(redis._scanCalls.every((c) => c.pattern === 'imrobot:replay:*')).toBe(true)
      expect(redis._scanCalls.every((c) => c.count === 100)).toBe(true)
      expect(redis._delCalls).toEqual([
        ['imrobot:replay:page-0', 'imrobot:replay:page-1'],
        ['imrobot:replay:page-2', 'imrobot:replay:page-3'],
        ['imrobot:replay:page-4', 'imrobot:replay:page-5'],
        ['imrobot:replay:page-6'],
      ])
    })

    it('keeps walking past pages where nothing matches and leaves other prefixes intact', async () => {
      // sorted keyspace: a:0..a:3 (other) come before imrobot:* -> the first pages match nothing
      const other = new RedisReplayStore(redis, { keyPrefix: 'a:' })
      for (let i = 0; i < 4; i++) await other.markUsedAsync(String(i))
      await store.markUsedAsync('x')
      await store.markUsedAsync('y')
      const zOther = new RedisReplayStore(redis, { keyPrefix: 'z:' })
      await zOther.markUsedAsync('after')

      await store.resetAsync()

      expect(redis._scanCalls.length).toBe(4)
      expect(redis._delCalls).toEqual([['imrobot:replay:x', 'imrobot:replay:y']])
      for (let i = 0; i < 4; i++) expect(await other.isUsedAsync(String(i))).toBe(true)
      expect(await zOther.isUsedAsync('after')).toBe(true)
      expect(await store.isUsedAsync('x')).toBe(false)
    })

    it('issues one SCAN and no DEL on an empty keyspace', async () => {
      await store.resetAsync()
      expect(redis._scanCalls.length).toBe(1)
      expect(redis._delCalls).toEqual([])
    })

    it('escapes glob characters in the prefix so only that literal prefix is reset', async () => {
      const bracket = new RedisReplayStore(redis, { keyPrefix: 'app[1]:' })
      const plain = new RedisReplayStore(redis, { keyPrefix: 'app1:' })
      const star = new RedisReplayStore(redis, { keyPrefix: 'svc*:' })
      const svcA = new RedisReplayStore(redis, { keyPrefix: 'svcA:' })
      await bracket.markUsedAsync('id')
      await plain.markUsedAsync('id')
      await star.markUsedAsync('id')
      await svcA.markUsedAsync('id')

      await bracket.resetAsync()
      await star.resetAsync()

      // unescaped, 'app[1]:*' would match 'app1:id' and 'svc*:*' would match 'svcA:id'
      expect(await bracket.isUsedAsync('id')).toBe(false)
      expect(await star.isUsedAsync('id')).toBe(false)
      expect(await plain.isUsedAsync('id')).toBe(true)
      expect(await svcA.isUsedAsync('id')).toBe(true)
      expect([...new Set(redis._scanCalls.map((c) => c.pattern))]).toEqual([
        'app\\[1\\]:*',
        'svc\\*:*',
      ])
    })
  })

  describe('key prefix', () => {
    it('uses default prefix imrobot:replay:', async () => {
      await store.markUsedAsync('my-challenge')
      expect(redis._store.has('imrobot:replay:my-challenge')).toBe(true)
    })

    it('uses custom prefix when configured', async () => {
      const customStore = new RedisReplayStore(redis, { keyPrefix: 'myapp:guard:' })
      await customStore.markUsedAsync('my-challenge')
      expect(redis._store.has('myapp:guard:my-challenge')).toBe(true)
    })
  })

  describe('destroy', () => {
    it('is a no-op (Redis lifecycle managed externally)', () => {
      expect(() => store.destroy()).not.toThrow()
    })

    it('can be called multiple times without error', () => {
      store.destroy()
      store.destroy()
    })
  })

  describe('concurrency safety (atomic NX)', () => {
    it('only one caller wins when two mark the same ID simultaneously', async () => {
      // Simulate two concurrent calls hitting the same key
      const [r1, r2] = await Promise.all([
        store.markUsedAsync('concurrent-challenge'),
        store.markUsedAsync('concurrent-challenge'),
      ])
      // Exactly one should win (true), one should detect replay (false)
      expect([r1, r2].filter(Boolean).length).toBe(1)
      expect([r1, r2].filter((v) => !v).length).toBe(1)
    })
  })

  describe('TTL configuration', () => {
    it('defaults to 5 minute TTL (300 seconds)', async () => {
      await store.markUsedAsync('ttl-test')
      const entry = redis._store.get('imrobot:replay:ttl-test')
      // TTL should be ~300 seconds from now (within 1 second tolerance)
      const ttlMs = entry!.expiresAt - Date.now()
      expect(ttlMs).toBeGreaterThan(299_000)
      expect(ttlMs).toBeLessThanOrEqual(300_000)
    })

    it('respects custom TTL configuration', async () => {
      const customStore = new RedisReplayStore(redis, { ttlMs: 60_000 })
      await customStore.markUsedAsync('custom-ttl')
      const entry = redis._store.get('imrobot:replay:custom-ttl')
      const ttlMs = entry!.expiresAt - Date.now()
      expect(ttlMs).toBeGreaterThan(59_000)
      expect(ttlMs).toBeLessThanOrEqual(60_000)
    })
  })
})
