import { beforeEach, describe, expect, it, vi } from 'vitest'
import { signCookieValue } from '@/lib/cookieSigner'

// GET /api/comments/[postId]: comments are part of what an unlock buys, so the
// server only sends them to the article's author and to readers who unlocked it.
// The real entitlement check, address matching and cookie signing run here; only
// the database (a few in-memory tables) and the signed-in account are stand-ins.

const POST = 'post-1'
const OTHER_POST = 'post-2'
const SECRET_TEXT = 'only paid readers should see this'

const state = vi.hoisted(() => ({ tables: {}, failing: null, acct: null }))

vi.mock('@/lib/db', () => ({
  adminDb: () => ({
    from(table) {
      let rows = [...(state.tables[table] ?? [])]
      const result = () =>
        state.failing === table
          ? { data: null, error: { message: 'database is down' } }
          : { data: rows, error: null }
      const query = {
        select: () => query,
        order: () => query,
        limit: (n) => ((rows = rows.slice(0, n)), query),
        eq: (col, v) => ((rows = rows.filter((r) => r[col] === v)), query),
        in: (col, vs) => ((rows = rows.filter((r) => vs.includes(r[col]))), query),
        is: (col, v) => ((rows = rows.filter((r) => (r[col] ?? null) === v)), query),
        maybeSingle: async () => {
          const { data, error } = result()
          return { data: data?.[0] ?? null, error }
        },
        then: (ok, bad) => Promise.resolve(result()).then(ok, bad),
      }
      return query
    },
  }),
}))

vi.mock('@/lib/authHelpers', () => ({ getAuthedAccount: async () => state.acct }))

async function read({ cookie = null, postId = POST } = {}) {
  const { GET } = await import('@/app/api/comments/[postId]/route')
  const res = await GET(
    {
      cookies: {
        get: (name) => (cookie && name === `unlock_${postId}` ? { value: cookie } : undefined),
      },
    },
    { params: Promise.resolve({ postId }) },
  )
  const text = await res.text()
  return { status: res.status, text, body: JSON.parse(text), headers: res.headers }
}

const reader = { accountId: 'acct-reader', authorId: 'author-reader', address: 'ecash:qlogin' }

describe('GET /api/comments/[postId] — who may read', () => {
  beforeEach(() => {
    state.failing = null
    state.acct = null
    state.tables = {
      posts: [
        { id: POST, author_id: 'author-writer' },
        { id: OTHER_POST, author_id: 'author-someone' },
      ],
      comments: [
        {
          id: 'c1',
          post_id: POST,
          txid: null,
          author_account_id: null,
          author_identity: '@someone',
          payer_address: 'ecash:qcommenter',
          content: SECRET_TEXT,
          deleted_at: null,
        },
      ],
      account_addresses: [
        { account_id: 'acct-reader', address: 'ecash:qlogin', kind: 'cashtab', is_primary: true },
        { account_id: 'acct-reader', address: 'ecash:qoldwallet', kind: 'cashtab', is_primary: false },
        { account_id: 'acct-reader', address: 'ecash:qpocket', kind: 'pocket', is_primary: false },
      ],
      accounts: [],
      comment_events: [],
      unlocks: [],
    }
  })

  const paid = (payer_address, post_id = POST, txid = 'tx-1') =>
    state.tables.unlocks.push({ id: `u-${txid}`, post_id, txid, payer_address })

  const expectBlocked = (r) => {
    expect(r.status).toBe(403)
    expect(r.body).toEqual({ error: 'Unlock this article to read its comments.' })
    expect(r.text).not.toContain(SECRET_TEXT)
    expect(r.text).not.toContain('qcommenter')
  }
  const expectReadable = (r) => {
    expect(r.status).toBe(200)
    expect(r.body.comments.map((c) => c.content)).toEqual([SECRET_TEXT])
  }

  it('blocks a visitor who never paid', async () => {
    paid('ecash:qsomeoneelse')
    expectBlocked(await read())
  })

  it('blocks a signed-in reader who never paid', async () => {
    state.acct = reader
    paid('ecash:qsomeoneelse')
    expectBlocked(await read())
  })

  it('blocks a reader who only unlocked a different article', async () => {
    state.acct = reader
    paid('ecash:qlogin', OTHER_POST)
    expectBlocked(await read())
  })

  it('blocks an admin who never unlocked: nobody is exempt from the paywall', async () => {
    state.acct = { ...reader, isAdmin: true }
    expectBlocked(await read())
  })

  it.each([
    ['their login wallet', 'ecash:qlogin'],
    ['an older wallet still linked to the account', 'ecash:qoldwallet'],
    ['their Pocket', 'ecash:qpocket'],
    ['an address stored without its prefix', 'qlogin'],
  ])('lets a signed-in reader in who paid from %s', async (_, address) => {
    state.acct = reader
    paid(address)
    expectReadable(await read())
  })

  it("lets the article's author in without paying", async () => {
    state.acct = { accountId: 'acct-writer', authorId: 'author-writer', address: 'ecash:qwriter' }
    expectReadable(await read())
  })

  it('lets a signed-out reader in on the device that paid', async () => {
    paid('ecash:qanyone')
    expectReadable(await read({ cookie: signCookieValue(POST, 'tx-1') }))
  })

  it("doesn't accept a made-up cookie, or one from another article", async () => {
    paid('ecash:qanyone')
    expectBlocked(await read({ cookie: `tx-1.${'0'.repeat(64)}` }))
    expectBlocked(await read({ cookie: signCookieValue(OTHER_POST, 'tx-1') }))
  })

  it('blocks a cookie whose payment is not on record', async () => {
    expectBlocked(await read({ cookie: signCookieValue(POST, 'tx-never-landed') }))
  })

  it("sends nothing for an article that doesn't exist", async () => {
    expectBlocked(await read({ postId: 'no-such-post' }))
  })

  it("doesn't ask a paid reader to pay again when the database is down", async () => {
    state.acct = reader
    paid('ecash:qlogin')
    state.failing = 'posts'
    const r = await read()
    expect(r.status).toBe(500)
    expect(r.body.error).toBe('Could not load comments.')
  })

  it('is never kept in a shared cache', async () => {
    expect((await read()).headers.get('cache-control')).toBe('private, no-store')
    state.acct = reader
    paid('ecash:qlogin')
    expect((await read()).headers.get('cache-control')).toBe('private, no-store')
  })
})
