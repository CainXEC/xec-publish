// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import sharp from 'sharp'
import { animation } from '../helpers/animation'

// A big GIF's whole trip: the browser's upload code → both real routes → storage.
// Faked: login, rate limit, safety check, and Supabase (kept in memory).
const mocks = vi.hoisted(() => ({
  acct: null,
  buckets: new Map(),
  failUploadOf: null,
  moderateAnimation: vi.fn(),
}))

vi.mock('@/lib/authHelpers', () => ({ getAuthedAccount: async () => mocks.acct }))
vi.mock('@/lib/rateLimit', () => ({ rateLimit: async () => true }))
vi.mock('@/lib/moderateImage', () => ({
  moderateImage: vi.fn(),
  moderateAnimation: mocks.moderateAnimation,
  ModerationUnavailableError: class extends Error {},
}))
vi.mock('@/lib/db', () => ({
  adminDb: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
      upsert: async () => ({ error: null }),
    }),
    storage: {
      from: (name) => {
        if (!mocks.buckets.has(name)) mocks.buckets.set(name, new Map())
        const files = mocks.buckets.get(name)
        return {
          upload: async (path, bytes) => {
            if (mocks.failUploadOf?.(path)) return { error: { message: 'disk full' } }
            files.set(path, { bytes, created_at: new Date().toISOString() })
            return { error: null }
          },
          download: async (path) =>
            files.has(path)
              ? { data: new Blob([files.get(path).bytes]), error: null }
              : { data: null, error: { message: 'not found' } },
          remove: async (paths) => {
            for (const p of paths) files.delete(p)
            return { error: null }
          },
          list: async (folder) => ({
            data: [...files]
              .filter(([p]) => p.startsWith(`${folder}/`))
              .map(([p, f]) => ({ name: p.slice(folder.length + 1), created_at: f.created_at })),
            error: null,
          }),
        }
      },
    },
  }),
}))

import { POST as postImage } from '@/app/api/feed/images/route'
import { POST as postPart } from '@/app/api/feed/images/part/route'
import { uploadPicture } from '@/components/feed/useComposerImages'

const ME = '11111111-1111-1111-1111-111111111111'
const ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const MB = 1024 * 1024
const parts = () => mocks.buckets.get('upload-parts') ?? new Map()
const stored = () => [...(mocks.buckets.get('feed-images') ?? new Map())]
const requests = []

/** Coloured noise doesn't squeeze, so this really is a GIF of several MB. */
async function bigGif() {
  const width = 640
  const height = 400
  const frames = 24
  const { data } = await sharp({
    create: { width, height: height * frames, channels: 3, background: '#888', noise: { type: 'gaussian', mean: 128, sigma: 50 } },
  })
    .raw()
    .toBuffer({ resolveWithObject: true })
  return sharp(data, { raw: { width, height: height * frames, channels: 3, pageHeight: height } })
    .gif({ delay: Array(frames).fill(70), loop: 0, effort: 1 })
    .toBuffer()
}

describe('a GIF too big for one request', () => {
  beforeEach(() => {
    mocks.acct = { accountId: ME }
    mocks.buckets.clear()
    mocks.failUploadOf = null
    mocks.moderateAnimation.mockReset().mockResolvedValue({ allowed: true, category: 'none', reason: '' })
    requests.length = 0
    vi.stubGlobal('fetch', async (path, init) => {
      const req = new Request(`https://example.test${path}`, init)
      const size = init.body?.size ?? 0
      requests.push({ path, size })
      if (size > 4.5 * MB) return new Response('FUNCTION_PAYLOAD_TOO_LARGE', { status: 413 }) // as Vercel does
      return path.startsWith('/api/feed/images/part') ? postPart(req) : postImage(req)
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('arrives in pieces and comes out moving, with nothing left behind', async () => {
    const gif = await bigGif()
    expect(gif.length).toBeGreaterThan(5 * MB)
    const hash = await uploadPicture(new File([gif], 'big.gif', { type: 'image/gif' }))

    expect(requests.length).toBe(Math.ceil(gif.length / (4 * MB)) + 1)
    expect(Math.max(...requests.map((r) => r.size))).toBeLessThanOrEqual(4 * MB)
    const [[path, file]] = stored()
    expect(path).toBe(`${hash}.webp`)
    expect(file.bytes.length).toBeLessThanOrEqual(4 * MB)
    expect((await sharp(file.bytes).metadata()).pages).toBe(24)
    expect(mocks.moderateAnimation).toHaveBeenCalledTimes(1)
    expect(parts().size).toBe(0)
  })

  it('clears the pieces of one that is refused', async () => {
    mocks.moderateAnimation.mockResolvedValue({ allowed: false, category: 'sexual', reason: '' })
    const file = new File([await bigGif()], 'big.gif', { type: 'image/gif' })
    await expect(uploadPicture(file)).rejects.toThrow(/can’t be posted/)
    expect(stored()).toHaveLength(0)
    expect(parts().size).toBe(0)
  })

  it('says so, and stores nothing, when a piece does not make it', async () => {
    mocks.failUploadOf = (path) => path.endsWith('-1')
    const file = new File([await bigGif()], 'big.gif', { type: 'image/gif' })
    await expect(uploadPicture(file)).rejects.toThrow('Could not save the picture. Try again.')
    expect(stored()).toHaveLength(0)
  })

  const sendPart = (query, body = 'x') =>
    postPart(new Request(`https://example.test/api/feed/images/part?${query}`, { method: 'POST', body }))
  const finish = (query) => postImage(new Request(`https://example.test/api/feed/images?${query}`, { method: 'POST' }))

  it('needs a login, a proper id and a sensible piece number', async () => {
    expect((await sendPart(`id=${ID}&n=0`)).status).toBe(200)
    for (const bad of ['', `id=${ID}`, `id=${ID}&n=4`, `id=${ID}&n=-1`, `id=${ID}&n=0.5`, 'id=../../x&n=0']) {
      expect((await sendPart(bad)).status, bad).toBe(400)
    }
    expect((await sendPart(`id=${ID}&n=0`, new Uint8Array(4 * MB + 1))).status).toBe(413)
    mocks.acct = null
    expect((await sendPart(`id=${ID}&n=0`)).status).toBe(401)
    expect((await finish(`id=${ID}&parts=1`)).status).toBe(401)
  })

  it('never joins another account’s pieces', async () => {
    await sendPart(`id=${ID}&n=0`, await animation(['#ff0000', '#00ff00']))
    mocks.acct = { accountId: '22222222-2222-2222-2222-222222222222' }
    expect((await finish(`id=${ID}&parts=1`)).status).toBe(400)
    expect(parts().size).toBe(1)
    mocks.acct = { accountId: ME }
    expect((await finish(`id=${ID}&parts=1`)).status).toBe(200)
  })

  it('limits how much can be left waiting, and clears what is old', async () => {
    const id = (i) => ID.slice(0, -2) + String(i).padStart(2, '0')
    for (let i = 0; i < 16; i++) expect((await sendPart(`id=${id(i)}&n=0`)).status).toBe(200)
    expect((await sendPart(`id=${id(16)}&n=0`)).status).toBe(429)
    for (const f of parts().values()) f.created_at = new Date(Date.now() - 11 * 60_000).toISOString()
    expect((await sendPart(`id=${id(16)}&n=0`)).status).toBe(200)
    expect(parts().size).toBe(1)
  })
})
