// Paid actions belong to whoever PAID. A stolen wallet stays linked to its account
// (its unlocks must keep working), so every route that records a paid action has to
// refuse one that was retired — or its thief could post under the owner's name.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const RETIRED = 'ecash:qretired'
const POCKET = 'ecash:qpocket'
const WALLET = 'ecash:qwallet'
const TX = 'a'.repeat(64)
const PARENT = 'b'.repeat(64)
const OTHER = '00000000-0000-4000-8000-000000000002'

const state = vi.hoisted(() => ({ rows: [], lookupError: null, inserts: [], payer: null }))

vi.mock('@/lib/db', () => {
  const builder = (table) => {
    const filters = []
    let inserted = null
    const run = () => {
      if (inserted) return { data: [{ id: 'new', ...inserted }], error: null }
      if (table === 'account_addresses') {
        if (state.lookupError) return { data: null, error: state.lookupError }
        return { data: state.rows.filter((r) => filters.every(([c, vals]) => !(c in r) || vals.includes(r[c]))), error: null }
      }
      if (table === 'accounts') return { data: [{ id: 'acct-1', author_id: 'author-1', display_handle: 'cain', active_handle_token_id: null }], error: null }
      if (table === 'authors') return { data: [{ id: 'author-2', xec_address: 'ecash:qother' }], error: null }
      if (table === 'posts') return { data: [{ id: 'p1', slug: 's', author_id: 'author-2', published: true, price_xec: 0, authors: { xec_address: 'ecash:qother' } }], error: null }
      // The post/comment being answered exists; the new payment isn't recorded yet.
      if (['feed_posts', 'comments'].includes(table) && filters.some(([c, v]) => ['txid', 'id'].includes(c) && !v.includes(TX))) {
        return { data: [{ id: 'c1', txid: PARENT, post_id: 'p1', payout_address: 'ecash:qother', author_account_id: 'acct-2', payer_address: 'ecash:qother', forum_id: null, deleted_at: null }], error: null }
      }
      return { data: [], error: null }
    }
    const one = async () => { const r = run(); return { data: r.data?.[0] ?? null, error: r.error } }
    const q = new Proxy({}, {
      get(_t, k) {
        if (k === 'then') return (ok, no) => Promise.resolve(run()).then(ok, no)
        if (k === 'eq') return (c, v) => (filters.push([c, [v]]), q)
        if (k === 'in') return (c, v) => (filters.push([c, v]), q)
        if (k === 'insert' || k === 'upsert') return (row) => { inserted = row; state.inserts.push(table); return q }
        if (k === 'single' || k === 'maybeSingle') return one
        return () => q
      },
    })
    return q
  }
  const client = { from: builder, rpc: async () => ({ data: [], error: null }) }
  return { adminDb: () => client, db: () => client }
})
vi.mock('@/lib/verifyFeedPost', async (original) => {
  const match = async () => ({ txid: TX, payerAddress: state.payer, sats: 10000, isFinal: true })
  return { ...(await original()), verifyFeedTxid: match, findFeedPayment: match, verifyCommentTxid: match, findCommentPayment: match, verifyTipTxid: match, findTipPayment: match }
})
vi.mock('chronik-client', () => ({
  ChronikClient: vi.fn(function ChronikClient() {
    return { address: () => ({ utxos: async () => ({ utxos: [] }), history: async () => ({ txs: [] }) }) }
  }),
}))
vi.mock('@/lib/authHelpers', () => ({ getAuthedAccount: async () => null, requireAuthorId: async () => null }))
// Someone the article gate already lets comment (gate itself: tested elsewhere).
vi.mock('@/lib/commentGate', async (original) => ({
  ...(await original()),
  resolveCommenter: async () => ({ ok: true, payerAddress: 'ecash:qwallet', accountId: 'acct-1' }),
}))
vi.mock('@/lib/rateLimit', () => ({ rateLimit: async () => true, getClientIp: () => '1.1.1.1' }))
vi.mock('next/cache', () => ({ revalidateTag: vi.fn(), revalidatePath: vi.fn(), unstable_cache: (fn) => fn }))
vi.mock('next/server', async (original) => ({ ...(await original()), after: vi.fn() }))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined, set: () => {} }) }))

const ROUTES = {
  'a feed post': ['feed_posts', () => import('@/app/api/feed/confirm/route'), { action: 'post', content: 'Hello' }],
  'a reaction': ['feed_events', () => import('@/app/api/feed/react/confirm/route'), { action: 'like', emoji: '❤️', targetTxid: PARENT }],
  'an article comment': ['comments', () => import('@/app/api/comments/confirm/route'), { postId: 'p1', content: 'Hello' }],
  'a comment like': ['comment_events', () => import('@/app/api/comments/react/confirm/route'), { emoji: '❤️', targetTxid: PARENT }],
  'a tip': ['feed_tips', () => import('@/app/api/profile/tip/confirm/route'), { toAccountId: OTHER }],
}

async function pay(name, payer) {
  const [table, load, body] = ROUTES[name]
  state.payer = payer
  state.inserts = []
  const { POST } = await load()
  const res = await POST(new NextRequest('http://localhost/x', { method: 'POST', body: JSON.stringify({ ...body, txid: TX }) }))
  return { status: res.status, body: await res.json(), recorded: state.inserts.includes(table) }
}

beforeEach(() => {
  process.env.PLATFORM_XEC_ADDRESS ||= 'ecash:qrw35trzq7hagejru2h3eqf5eyhxxmg4cul69u7am3'
  process.env.COOKIE_SECRET = 'test-secret'
  state.lookupError = null
  state.rows = [
    { address: WALLET, kind: 'wallet', account_id: 'acct-1', is_primary: true, retired_at: null },
    { address: POCKET, kind: 'pocket', account_id: 'acct-1', is_primary: false, retired_at: null },
    { address: 'ecash:qother', kind: 'wallet', account_id: OTHER, is_primary: true, retired_at: null },
    { address: RETIRED, kind: 'pocket', account_id: 'acct-1', is_primary: false, retired_at: '2026-12-28T00:00:00Z' },
  ]
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

describe.each(Object.keys(ROUTES))('%s', (name) => {
  it.each([['the main wallet', WALLET], ['the current Pocket', POCKET]])('is recorded when paid from %s', async (_who, payer) => {
    const r = await pay(name, payer)
    expect(r.body.error).toBeUndefined()
    expect(r).toMatchObject({ status: 200, recorded: true })
  })
  it('is refused when paid from a retired wallet', async () => {
    const r = await pay(name, RETIRED)
    expect(r).toMatchObject({ status: 403, recorded: false })
    expect(r.body.error).toMatch(/retired/)
  })
})

describe('resolveOrCreateAccount', () => {
  it('refuses a retired address stored without the ecash: prefix', async () => {
    const { resolveOrCreateAccount } = await import('@/lib/walletAuth')
    state.rows.at(-1).address = 'qretired'
    await expect(resolveOrCreateAccount('qretired')).rejects.toThrow(/retired/)
  })
  it('records nothing when the lookup itself fails', async () => {
    const { resolveOrCreateAccount } = await import('@/lib/walletAuth')
    state.lookupError = { message: 'db down' }
    state.inserts = []
    await expect(resolveOrCreateAccount(RETIRED)).rejects.toThrow(/lookup failed/)
    expect(state.inserts).toEqual([])
  })
})
