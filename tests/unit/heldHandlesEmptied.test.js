import { describe, it, expect, vi, beforeEach } from 'vitest'

// -----------------------------------------------------------------------------
// @null_hypothesis's owner sent all three handles to a new wallet, and the old
// wallet's profile kept showing the three cards for good. The profile strip is
// cached, and "holds no handles" was treated like a failed check: the refresh
// threw, and Next keeps serving the old entry when a refresh throws.
//
// The cache here behaves the way Next's does: a fresh entry is served as is, an
// expired one is served while it refreshes behind it, and a refresh that throws
// leaves the old entry in place.
// -----------------------------------------------------------------------------

const h = vi.hoisted(() => ({
  store: new Map(),
  refreshes: [],
  chain: { utxos: [] },
  chainReads: 0,
  dbError: null,
}))

vi.mock('next/cache', () => ({
  revalidateTag: vi.fn(),
  unstable_cache: (fn, keyParts) => async () => {
    const key = JSON.stringify(keyParts)
    const entry = h.store.get(key)
    if (entry && !entry.expired) return entry.value
    if (entry) {
      h.refreshes.push(fn().then((value) => h.store.set(key, { value }), () => {}))
      return entry.value
    }
    const value = await fn()
    h.store.set(key, { value })
    return value
  },
}))
vi.mock('chronik-client', () => ({
  ChronikClient: class {
    address() {
      return {
        utxos: async () => {
          h.chainReads += 1
          if (h.chain instanceof Error) throw h.chain
          return h.chain
        },
      }
    }
  },
}))
vi.mock('@/lib/db', () => ({
  adminDb: () => ({
    from: () => ({
      select: () => ({
        in: async (_col, ids) =>
          h.dbError
            ? { data: null, error: h.dbError }
            : {
                data: ids
                  .filter((id) => id.startsWith('handle-'))
                  .map((id) => ({ token_id: id, handle: id.slice(7), image_url: null, created_at: null })),
                error: null,
              },
      }),
    }),
  }),
}))

import { addressHoldsToken, cachedHeldHandlesForDisplay, heldHandlesForAddress } from '@/lib/heldHandles'

const WALLET = 'qpthw95nw7ggdrga67qc4hl3ph0wuce8juk9d5lt4a'
const holding = (...ids) => ({ utxos: ids.map((tokenId) => ({ token: { tokenId } })) })
const expireCache = () => h.store.forEach((entry) => (entry.expired = true))

/** One profile visit, including the refresh it leaves running behind it. */
async function visit() {
  const cards = (await cachedHeldHandlesForDisplay(WALLET)).map((c) => c.handle)
  await Promise.all(h.refreshes.splice(0))
  return cards
}

beforeEach(() => {
  h.store.clear()
  h.refreshes.length = 0
  h.chain = holding()
  h.chainReads = 0
  h.dbError = null
})

describe('a profile whose wallet gave away its last handle', () => {
  it('drops the cards once the cached list is refreshed', async () => {
    h.chain = holding('handle-null_hypothesis', 'handle-open_source')
    expect(await visit()).toEqual(['null_hypothesis', 'open_source'])

    h.chain = holding()
    expireCache()
    await visit() // may still show the old list while it refreshes
    expect(await visit()).toEqual([])
  })

  it('drops them when the wallet still holds tokens that are not handles', async () => {
    h.chain = holding('handle-open_source')
    await visit()

    h.chain = holding('some-other-token')
    expireCache()
    await visit()
    expect(await visit()).toEqual([])
  })
})

describe('a check that failed', () => {
  it('keeps the cards when the chain lookup fails', async () => {
    h.chain = holding('handle-cain')
    await visit()

    h.chain = new Error('chronik down')
    expireCache()
    await visit()
    expect(await visit()).toEqual(['cain'])
  })

  it('keeps the cards when the handle registry fails', async () => {
    h.chain = holding('handle-cain')
    await visit()

    h.dbError = { message: 'timeout' }
    expireCache()
    await visit()
    expect(await visit()).toEqual(['cain'])
  })

  it('is not remembered as "holds none"', async () => {
    h.chain = new Error('chronik down')
    expect(await visit()).toEqual([])
    expect(h.store.size).toBe(0)

    h.chain = holding('handle-cain')
    expect(await visit()).toEqual(['cain'])
  })
})

describe('a wallet that holds no handles yet', () => {
  it('shows its first handle on the next visit, even inside the cache window', async () => {
    expect(await visit()).toEqual([])
    h.chain = holding('handle-first')
    expect(await visit()).toEqual(['first'])
  })

  it('shows it straight away after a long quiet spell too', async () => {
    await visit()
    expireCache()
    h.chain = holding('handle-first')
    expect(await visit()).toEqual(['first'])
  })

  it('asks the chain once, not twice, on a first visit', async () => {
    await visit()
    expect(h.chainReads).toBe(1)
  })
})

describe('the paths that do not use the cache', () => {
  it('still read a failed lookup as "no handles" and "does not hold it"', async () => {
    h.chain = new Error('chronik down')
    expect(await heldHandlesForAddress(WALLET)).toEqual([])
    expect(await addressHoldsToken(WALLET, 'handle-cain')).toBe(false)
  })

  it('still find a handle the wallet holds', async () => {
    h.chain = holding('handle-cain')
    expect(await addressHoldsToken(WALLET, 'handle-cain')).toBe(true)
    expect(await addressHoldsToken(WALLET, 'handle-other')).toBe(false)
  })
})
