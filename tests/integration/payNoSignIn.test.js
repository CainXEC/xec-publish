// Paying signs you in — unless the paying address may only SPEND (a Pocket, or a
// stolen wallet retired by setting its account_addresses.kind to 'pocket').
// Otherwise whoever holds a stolen key could buy one article and be signed in as
// the account it's linked to.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const WALLET = 'ecash:qwallet'
const RETIRED = 'ecash:qretired'

const state = vi.hoisted(() => ({ rows: [], lookupError: null, cookie: null }))

// Just enough of Supabase to answer the queries these two paths make.
vi.mock('@/lib/db', () => {
  const query = (table) => {
    const filters = []
    const run = () => {
      if (table === 'account_addresses') {
        const byKind = filters.some(([c]) => c === 'kind')
        if (byKind && state.lookupError) return { data: null, error: state.lookupError }
        return { data: state.rows.filter((r) => filters.every(([c, vals]) => vals.includes(r[c]))), error: null }
      }
      if (table === 'accounts') return { data: [{ id: 'acct-1', author_id: 'author-1', display_handle: 'cain', active_handle_token_id: null }], error: null }
      if (table === 'posts') return { data: [{ id: 'p1', price_xec: 100, author_id: 'a1', authors: { xec_address: 'ecash:qauthor' }, body: '<p>Secret.</p>' }], error: null }
      return { data: [], error: null }
    }
    const q = {
      select: () => q,
      update: () => q,
      order: () => q,
      not: () => q,
      eq: (c, v) => (filters.push([c, [v]]), q),
      in: (c, v) => (filters.push([c, v]), q),
      limit: async () => run(),
      maybeSingle: async () => { const r = run(); return { data: r.data?.[0] ?? null, error: r.error } },
      then: (ok, no) => Promise.resolve(run()).then(ok, no),
    }
    return q
  }
  const client = { from: query, rpc: vi.fn() }
  return { adminDb: () => client, db: () => client }
})
vi.mock('chronik-client', () => ({
  ChronikClient: vi.fn(function ChronikClient() {
    return { address: () => ({ utxos: async () => ({ utxos: [] }), history: async () => ({ txs: [] }) }) }
  }),
}))
const verifyAndRecordUnlock = vi.hoisted(() => vi.fn())
vi.mock('@/lib/verifyPaymentUnlock', () => ({ verifyAndRecordUnlock }))
vi.mock('@/lib/cookieSigner', () => ({ signCookieValue: () => 'signed-cookie' }))
vi.mock('@/lib/rateLimit', () => ({ rateLimit: async () => true, getClientIp: () => '1.1.1.1' }))
vi.mock('@/lib/feedNotifications', () => ({ recordArticleNotification: vi.fn() }))
vi.mock('next/server', async (original) => ({ ...(await original()), after: vi.fn() }))
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined, set: (_name, value) => { state.cookie = value } }),
}))

async function unlockPaidFrom(payerAddress) {
  verifyAndRecordUnlock.mockResolvedValueOnce({ ok: true, txid: 'abc123', payerAddress })
  const { POST } = await import('@/app/api/verify-payment/route')
  const res = await POST({
    headers: { get: () => null },
    cookies: { get: () => undefined },
    json: async () => ({ txid: 'abc123', postId: 'p1' }),
  })
  return { unlocked: (await res.json()).unlocked, session: res.cookies.get('pow_session')?.value ?? null }
}

async function mintPaidFrom(address) {
  const { autoLoginByPayment } = await import('@/lib/payAutoLogin')
  await autoLoginByPayment({ cookies: { get: () => undefined } }, address)
  return state.cookie
}

beforeEach(() => {
  process.env.COOKIE_SECRET = 'test-secret'
  state.rows = [
    { address: WALLET, kind: 'wallet', account_id: 'acct-1', is_primary: true },
    { address: RETIRED, kind: 'pocket', account_id: 'acct-1', is_primary: false },
  ]
  state.lookupError = null
  state.cookie = null
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

describe('paying for an article', () => {
  it('signs in the account when paid from its real wallet', async () => {
    const r = await unlockPaidFrom(WALLET)
    expect(r.unlocked).toBe(true)
    expect(r.session).toBeTruthy()
  })
  it('unlocks but does NOT sign in when paid from a spend-only address', async () => {
    expect(await unlockPaidFrom(RETIRED)).toEqual({ unlocked: true, session: null })
  })
  it('catches a spend-only address stored without the ecash: prefix', async () => {
    state.rows[1].address = 'qretired'
    expect(await unlockPaidFrom(RETIRED)).toEqual({ unlocked: true, session: null })
  })
  it('does not sign in when the check itself fails, but still unlocks', async () => {
    state.lookupError = { message: 'db down' }
    expect(await unlockPaidFrom(WALLET)).toEqual({ unlocked: true, session: null })
  })
})

describe('paying for a mint or claim', () => {
  it('signs in the account when paid from its real wallet', async () => {
    expect(await mintPaidFrom(WALLET)).toBeTruthy()
  })
  it('does NOT sign in when paid from a spend-only address', async () => {
    expect(await mintPaidFrom(RETIRED)).toBeNull()
  })
  it('does not sign in when the check itself fails', async () => {
    state.lookupError = { message: 'db down' }
    expect(await mintPaidFrom(WALLET)).toBeNull()
  })
})
