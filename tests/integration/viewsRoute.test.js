import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ getSession: vi.fn(), rpc: vi.fn() }))
vi.mock('@/lib/session', () => ({ getSession: mocks.getSession }))
vi.mock('@/lib/db', () => ({ adminDb: () => ({ rpc: mocks.rpc }) }))
const { GET, POST } = await import('@/app/api/views/route')

const TX = 'a'.repeat(64)
const ART = '00000000-0000-4000-8000-00000000000a'
const UA = 'Mozilla/5.0 (Windows NT 10.0) Chrome/143.0 Safari/537.36'
const post = (body, headers = {}) =>
  POST(new Request('http://x/api/views', {
    method: 'POST',
    headers: { 'user-agent': UA, 'x-forwarded-for': '203.0.113.9', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }))

describe('/api/views', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('COOKIE_SECRET', 'test-secret')
    mocks.getSession.mockResolvedValue(null)
    mocks.rpc.mockResolvedValue({ data: [], error: null })
  })

  it('records a batch without passing the address on', async () => {
    expect((await post({ posts: [TX, TX, 'junk'], articles: [ART, 7] })).status).toBe(204)
    const [fn, args] = mocks.rpc.mock.calls[0]
    expect(fn).toBe('record_views')
    expect(args).toMatchObject({ p_account: null, p_posts: [TX], p_articles: [ART] })
    expect(JSON.stringify(args)).not.toContain('203.0.113.9')
  })
  it('takes the account from the session, never the body', async () => {
    mocks.getSession.mockResolvedValue({ accountId: 'me' })
    await post({ posts: [TX], p_account: 'someone', accountId: 'someone' })
    expect(mocks.rpc.mock.calls[0][1].p_account).toBe('me')
  })
  it('ignores bots, other sites, junk and empty batches', async () => {
    await post({ posts: [TX] }, { 'user-agent': 'Googlebot/2.1' })
    await post({ posts: [TX] }, { 'sec-fetch-site': 'cross-site' })
    await post('not json')
    await post({ posts: ['x'] })
    expect(mocks.rpc).not.toHaveBeenCalled()
  })
  it('caps a batch at 50', async () => {
    await post({ posts: Array.from({ length: 90 }, (_, i) => i.toString(16).padStart(64, '0')) })
    expect(mocks.rpc.mock.calls[0][1].p_posts).toHaveLength(50)
  })
  it('stays quiet when the database is unavailable', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.rpc.mockRejectedValue(new Error('down'))
    expect((await post({ posts: [TX] })).status).toBe(204)
  })
  it('gives own counts only to a signed-in account', async () => {
    const get = () => GET(new Request(`http://x/api/views?posts=${TX}`)).then((r) => r.json())
    expect(await get()).toEqual({ post: {}, article: {} })
    expect(mocks.rpc).not.toHaveBeenCalled()
    mocks.getSession.mockResolvedValue({ accountId: 'me' })
    mocks.rpc.mockResolvedValue({ data: [{ kind: 'post', item_id: TX, views: 3 }], error: null })
    expect(await get()).toEqual({ post: { [TX]: 3 }, article: {} })
    expect(mocks.rpc).toHaveBeenCalledWith('get_own_view_counts', expect.objectContaining({ p_account: 'me' }))
  })
})
