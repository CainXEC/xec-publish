import { beforeEach, describe, expect, it, vi } from 'vitest'

// The player's source route decides who hears what. A mistake here gives away
// a paid recording, so each kind of listener is pinned down.
const s = vi.hoisted(() => ({ post: null, entitled: false, acct: null, paid: null, latest: null }))

vi.mock('@/lib/db', () => ({
  adminDb: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: s.post, error: null }) }) }),
    }),
    storage: {
      from: () => ({
        createSignedUrl: async (path) => ({ data: { signedUrl: `https://files.test/${path}` }, error: null }),
      }),
    },
  }),
}))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }))
vi.mock('@/lib/authHelpers', () => ({ getAuthedAccount: async () => s.acct }))
vi.mock('@/lib/verifyPostReaderEntitlement', () => ({ verifyPostReaderEntitlement: async () => s.entitled }))
vi.mock('@/lib/articleAudio', async (original) => ({
  ...(await original()),
  paidAudio: async () => s.paid,
  latestAudio: async () => s.latest,
}))

const LOCKED = '<p>open</p><div data-paywall-break="true"></div><p>secret</p>'

async function get(query = '', headers = {}) {
  const { GET } = await import('@/app/api/posts/audio/[postId]/route')
  const res = await GET(new Request(`https://x.test/api/posts/audio/p1${query}`, { headers }), {
    params: Promise.resolve({ postId: 'p1' }),
  })
  return { status: res.status, file: res.ok ? await res.text() : null, headers: res.headers }
}

// Storage: answers with the name of the file it was asked for.
const storage = vi.fn(
  async (url, init) =>
    new Response(new URL(url).pathname.slice(1), {
      status: init.headers.Range ? 206 : 200,
      headers: init.headers.Range ? { 'content-range': 'bytes 0-9/99' } : {},
    }),
)

beforeEach(() => {
  vi.stubGlobal('fetch', storage)
  storage.mockClear()
  s.post = { id: 'p1', author_id: 'a1', published: true, body: LOCKED }
  s.entitled = false
  s.acct = null
  s.paid = { id: 'paid', post_id: 'p1' }
  s.latest = { id: 'new', post_id: 'p1' }
})

describe('/api/posts/audio', () => {
  it('gives a non-paying reader the sample file, never the full one', async () => {
    expect(await get()).toMatchObject({ status: 200, file: 'p1/paid-sample.mp3' })
    expect(await get('?full=1')).toMatchObject({ status: 403, file: null })
  })

  it('gives the full recording to someone who unlocked it', async () => {
    s.entitled = true
    expect((await get('?full=1')).file).toBe('p1/paid.mp3')
  })

  it('keeps the full recording for payers even when the text is all free', async () => {
    s.post.body = '<p>all open</p>'
    expect((await get('?full=1')).status).toBe(403)
    expect((await get()).file).toBe('p1/paid-sample.mp3')
  })

  it('keeps an unpaid recording to its author', async () => {
    s.acct = { authorId: 'someone-else' }
    expect((await get('?draft=1')).status).toBe(404)
    s.acct = { authorId: 'a1' }
    expect((await get('?draft=1')).file).toBe('p1/new.mp3')
    s.paid = null
    expect((await get()).status).toBe(404)
  })

  it('serves nothing for an unpublished article', async () => {
    s.post.published = false
    s.entitled = true
    expect((await get()).status).toBe(404)
    expect((await get('?full=1')).status).toBe(404)
  })

  it('never reveals the storage address, and sends one piece at a time', async () => {
    const { status, headers } = await get('', { range: 'bytes=0-' })
    expect(status).toBe(206)
    expect(storage.mock.calls[0][1].headers.Range).toBe('bytes=0-2097151')
    expect(headers.get('content-range')).toBe('bytes 0-9/99')
    expect([...headers.values()].join()).not.toContain('files.test')
    await get('', { range: 'bytes=0-1' }) // Safari's opening probe
    expect(storage.mock.calls[1][1].headers.Range).toBe('bytes=0-1')
  })

  it('refuses to open as a page, even for someone who paid', async () => {
    s.entitled = true
    expect((await get('?full=1', { 'sec-fetch-dest': 'document' })).status).toBe(404)
    expect((await get('?full=1', { 'sec-fetch-dest': 'audio' })).status).toBe(200)
    expect(storage).toHaveBeenCalledTimes(1)
  })
})
