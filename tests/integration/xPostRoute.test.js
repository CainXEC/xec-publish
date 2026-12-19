import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const mocks = vi.hoisted(() => ({ fetchTweet: vi.fn(), rateLimit: vi.fn() }))
vi.mock('react-tweet/api', () => ({ fetchTweet: mocks.fetchTweet }))
vi.mock('@/lib/rateLimit', () => ({ rateLimit: mocks.rateLimit, getClientIp: () => 'test-ip' }))

import { GET } from '@/app/api/x-post/[id]/route'

const ID = '2134320295117033964'
const call = (id = ID) => GET(new Request(`https://example.test/api/x-post/${id}`), { params: Promise.resolve({ id }) })

const OEMBED = {
  author_name: "Cain's Chronicles",
  author_url: 'https://x.com/caincurrency',
  html:
    '<blockquote class="twitter-tweet" data-dnt="true"><p lang="en" dir="ltr">POW is different in… ' +
    '<a href="https://t.co/RyxT2E2DL4">https://t.co/RyxT2E2DL4</a></p>&mdash; Cain&#39;s Chronicles (@caincurrency) ' +
    `<a href="https://x.com/caincurrency/status/${ID}?ref_src=twsrc%5Etfw">December 19, 2026</a></blockquote>\n\n`,
}

const forbidden = () => Object.assign(new Error('Forbidden.'), { name: 'TwitterApiError', status: 403 })

describe('GET /api/x-post/[id]', () => {
  let fetchSpy
  beforeEach(() => {
    mocks.fetchTweet.mockReset()
    mocks.rateLimit.mockReset().mockResolvedValue(true)
    fetchSpy = vi.spyOn(globalThis, 'fetch')
  })
  afterEach(() => fetchSpy.mockRestore())

  it('serves the rich post when X syndication answers', async () => {
    mocks.fetchTweet.mockResolvedValue({
      data: { id_str: ID, text: 'hi', display_text_range: [0, 2], user: { name: 'A', screen_name: 'a' } },
    })
    const res = await call()
    expect(res.status).toBe(200)
    const { data } = await res.json()
    expect(data.pow_lite).toBeUndefined()
    expect(data.text).toBe('hi')
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('says unavailable when syndication reports the post gone', async () => {
    mocks.fetchTweet.mockResolvedValue({ notFound: true })
    expect((await call()).status).toBe(404)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('falls back to X oEmbed when syndication refuses (403)', async () => {
    mocks.fetchTweet.mockRejectedValue(forbidden())
    fetchSpy.mockResolvedValue(new Response(JSON.stringify(OEMBED), { headers: { 'content-type': 'application/json' } }))
    const res = await call()
    expect(res.status).toBe(200)
    const { data } = await res.json()
    expect(data).toMatchObject({
      pow_lite: true,
      id_str: ID,
      user: { name: "Cain's Chronicles", screen_name: 'caincurrency' },
      segments: [{ text: 'POW is different in…' }],
      date_text: 'December 19, 2026',
      truncated: true,
    })
    expect(String(fetchSpy.mock.calls[0][0])).toMatch(/^https:\/\/publish\.x\.com\/oembed\?url=https%3A%2F%2Fx\.com%2Fi%2Fstatus%2F2134320295117033964&/)
  })

  it('says unavailable when oEmbed has no such post', async () => {
    mocks.fetchTweet.mockRejectedValue(forbidden())
    fetchSpy.mockResolvedValue(new Response('{}', { status: 404 }))
    expect((await call()).status).toBe(404)
  })

  it('fails soft (502) when both sources fail', async () => {
    mocks.fetchTweet.mockRejectedValue(forbidden())
    fetchSpy.mockRejectedValue(new Error('network down'))
    const res = await call()
    expect(res.status).toBe(502)
  })

  it('rejects a bad id before calling X', async () => {
    expect((await call('abc')).status).toBe(400)
    expect(mocks.fetchTweet).not.toHaveBeenCalled()
  })
})
