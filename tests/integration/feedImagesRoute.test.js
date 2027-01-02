import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { animation, reorderGif } from '../helpers/animation'

// Real sharp (the cleaning is the thing under test); fake login, rate limit,
// database + storage, and safety check.
const mocks = vi.hoisted(() => {
  class ModerationUnavailableError extends Error {}
  return {
    acct: { accountId: '11111111-1111-1111-1111-111111111111' },
    rateLimit: vi.fn(),
    moderateImage: vi.fn(),
    moderateAnimation: vi.fn(),
    ModerationUnavailableError,
    rows: new Map(),
    uploads: [],
    upserts: [],
  }
})

vi.mock('@/lib/authHelpers', () => ({ getAuthedAccount: async () => mocks.acct }))
vi.mock('@/lib/rateLimit', () => ({ rateLimit: mocks.rateLimit }))
vi.mock('@/lib/moderateImage', () => ({
  moderateImage: mocks.moderateImage,
  moderateAnimation: mocks.moderateAnimation,
  ModerationUnavailableError: mocks.ModerationUnavailableError,
}))
vi.mock('@/lib/db', () => ({
  adminDb: () => ({
    from: () => ({
      select: () => ({
        eq: (_col, hash) => ({
          maybeSingle: async () => ({ data: mocks.rows.get(hash) ?? null, error: null }),
        }),
      }),
      upsert: async (row) => {
        mocks.upserts.push(row)
        mocks.rows.set(row.hash, row)
        return { error: null }
      },
    }),
    storage: {
      from: (bucket) => ({
        upload: async (path, bytes, opts) => {
          mocks.uploads.push({ bucket, path, bytes, opts })
          return { error: null }
        },
      }),
    },
  }),
}))

import { POST } from '@/app/api/feed/images/route'

const post = (body, type = 'image/jpeg', query = '') =>
  POST(
    new Request(`https://example.test/api/feed/images${query}`, {
      method: 'POST',
      headers: { 'content-type': type },
      body,
    }),
  )

/** A 3000×1500 photo-like JPEG carrying camera + GPS metadata. */
async function phonePhoto() {
  return sharp({ create: { width: 3000, height: 1500, channels: 3, background: { r: 40, g: 120, b: 200 } } })
    .withExif({
      IFD0: { Make: 'TestPhone', Model: 'X1', Copyright: 'private' },
      IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '37/1 46/1 30/1', GPSLongitudeRef: 'W', GPSLongitude: '122/1 25/1 9/1' },
    })
    .jpeg({ quality: 90 })
    .toBuffer()
}

describe('POST /api/feed/images', () => {
  beforeEach(() => {
    mocks.acct = { accountId: '11111111-1111-1111-1111-111111111111' }
    mocks.rateLimit.mockReset().mockResolvedValue(true)
    mocks.moderateImage.mockReset().mockResolvedValue({ allowed: true, category: 'none', reason: 'ok' })
    mocks.moderateAnimation.mockReset().mockResolvedValue({ allowed: true, category: 'none', reason: 'ok' })
    mocks.rows.clear()
    mocks.uploads.length = 0
    mocks.upserts.length = 0
  })

  it('cleans, checks and stores a picture under the sha256 of the stored bytes', async () => {
    const input = await phonePhoto()
    expect((await sharp(input).metadata()).exif).toBeTruthy() // the test photo really carries metadata

    const res = await post(input)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.ok).toBe(true)
    expect(body.width).toBe(2048) // capped at 2048 on the long side
    expect(body.height).toBe(1024)

    expect(mocks.uploads).toHaveLength(1)
    const { bucket, path, bytes, opts } = mocks.uploads[0]
    expect(bucket).toBe('feed-images')
    expect(path).toBe(`${body.hash}.webp`)
    expect(opts.contentType).toBe('image/webp')
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(body.hash)

    const stored = await sharp(bytes).metadata()
    expect(stored.format).toBe('webp')
    expect(stored.exif).toBeUndefined() // GPS + camera data gone
    expect(stored.icc).toBeUndefined()

    expect(mocks.moderateImage).toHaveBeenCalledTimes(1)
    const checked = await sharp(mocks.moderateImage.mock.calls[0][0]).metadata()
    expect(checked.format).toBe('jpeg')
    expect(Math.max(checked.width, checked.height)).toBeLessThanOrEqual(1024)

    expect(mocks.upserts.at(-1)).toMatchObject({ hash: body.hash, status: 'ok', account_id: mocks.acct.accountId })
  })

  it('refuses a picture the safety check rejects, and never stores it', async () => {
    mocks.moderateImage.mockResolvedValue({ allowed: false, category: 'sexual', reason: 'nudity' })
    const res = await post(await phonePhoto())
    expect(res.status).toBe(422)
    expect(mocks.uploads).toHaveLength(0)
    expect(mocks.upserts.at(-1)).toMatchObject({ status: 'blocked', category: 'sexual' })
  })

  it('refuses the same picture again without re-checking it', async () => {
    mocks.moderateImage.mockResolvedValue({ allowed: false, category: 'violence', reason: 'gore' })
    const input = await phonePhoto()
    await post(input)
    mocks.moderateImage.mockClear()
    const res = await post(input)
    expect(res.status).toBe(422)
    expect(mocks.moderateImage).not.toHaveBeenCalled()
  })

  it('re-uses an already-stored picture without re-checking it', async () => {
    const input = await phonePhoto()
    const first = await (await post(input)).json()
    mocks.moderateImage.mockClear()
    const again = await post(input)
    expect(again.status).toBe(200)
    expect((await again.json()).hash).toBe(first.hash)
    expect(mocks.moderateImage).not.toHaveBeenCalled()
  })

  it('says "try again" when the safety check can’t run — never stores unchecked', async () => {
    mocks.moderateImage.mockRejectedValue(new mocks.ModerationUnavailableError('down'))
    const res = await post(await phonePhoto())
    expect(res.status).toBe(503)
    expect(mocks.uploads).toHaveLength(0)
  })

  it('needs a logged-in account', async () => {
    mocks.acct = null
    const res = await post(await phonePhoto())
    expect(res.status).toBe(401)
  })

  it('is rate limited per account', async () => {
    mocks.rateLimit.mockResolvedValue(false)
    const res = await post(await phonePhoto())
    expect(res.status).toBe(429)
    expect(mocks.rateLimit.mock.calls[0][0]).toBe(`acct:${mocks.acct.accountId}`)
  })

  it('refuses files that are not ordinary pictures', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
    expect((await post(svg, 'image/svg+xml')).status).toBe(415)
    expect((await post(Buffer.from('not a picture at all'), 'image/png')).status).toBe(415)
    expect(mocks.uploads).toHaveLength(0)
  })

  const sample = (format) =>
    sharp({ create: { width: 40, height: 30, channels: 3, background: '#2878c8' } }).toFormat(format).toBuffer()

  it.each(['jpeg', 'png', 'webp', 'gif'])('takes a %s picture', async (format) => {
    expect((await post(await sample(format), `image/${format}`)).status).toBe(200)
    expect(mocks.uploads).toHaveLength(1)
  })

  // These are never opened, whatever the upload claims to be: the image engine's
  // readers for them are switched off, not just refused after a look inside.
  it.each(['avif', 'tiff'])('refuses a %s file without opening it', async (format) => {
    const input = await sample(format)
    expect((await post(input, 'image/jpeg')).status).toBe(415)
    await expect(sharp(input).metadata()).rejects.toThrow(/unsupported image format/)
  })

  it('refuses an oversized upload', async () => {
    const big = Buffer.alloc(4 * 1024 * 1024 + 1)
    expect((await post(big)).status).toBe(413)
  })

  describe('a moving picture', () => {
    const RGB = ['#ff0000', '#00ff00', '#0000ff']
    /** Is this colour anywhere in these JPEGs? */
    const showsColour = async (jpegs, hex) => {
      const want = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
      for (const jpeg of jpegs) {
        const px = await sharp(jpeg).raw().toBuffer()
        for (let i = 0; i < px.length; i += 3) {
          if (want.every((v, c) => Math.abs(px[i + c] - v) < 12)) return true
        }
      }
      return false
    }

    it.each(['gif', 'webp'])('keeps a %s moving: every frame, its timing and its looping', async (format) => {
      const res = await post(await animation(RGB, { format, delay: 120, loop: 2, exif: format === 'webp' }), `image/${format}`)
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body).toMatchObject({ ok: true, width: 60, height: 40 }) // one frame's size, not the stack's

      const { path, bytes } = mocks.uploads[0]
      expect(path).toBe(`${createHash('sha256').update(bytes).digest('hex')}.webp`)
      const stored = await sharp(bytes).metadata()
      expect(stored).toMatchObject({ format: 'webp', pages: 3, delay: [120, 120, 120], loop: 2 })
      expect(stored.exif).toBeUndefined()
      expect(mocks.upserts.at(-1)).toMatchObject({ status: 'ok', width: 60, height: 40 })
    })

    it('shrinks a large one and still keeps it moving', async () => {
      const res = await post(await animation(RGB, { width: 2400, height: 1200 }), 'image/gif')
      expect(await res.json()).toMatchObject({ ok: true, width: 2048, height: 1024 })
      expect((await sharp(mocks.uploads[0].bytes).metadata()).pages).toBe(3)
    })

    it('stores a long full-HD one smaller, with every frame', async () => {
      const gif = await animation(Array.from({ length: 40 }, (_, i) => (i % 2 ? '#202020' : '#e0e0e0')), {
        width: 1920,
        height: 1080,
      })
      const body = await (await post(gif, 'image/gif')).json()
      expect(body.ok).toBe(true)
      expect(body.width).toBeLessThan(1920)
      expect(body.width / body.height).toBeCloseTo(16 / 9, 1)
      expect(body.width * body.height * 40).toBeLessThan(51_000_000)
      expect((await sharp(mocks.uploads[0].bytes).metadata()).pages).toBe(40)
    })

    it('safety-checks every frame, so nothing can hide in a later one', async () => {
      const colours = Array.from({ length: 40 }, (_, i) => (i % 2 ? '#202020' : '#e0e0e0'))
      colours[30] = '#ff00ff'
      await post(await animation(colours), 'image/gif')
      expect(mocks.moderateImage).not.toHaveBeenCalled()
      expect(mocks.moderateAnimation).toHaveBeenCalledTimes(1)
      const [sheets] = mocks.moderateAnimation.mock.calls[0]
      expect(sheets).toHaveLength(4)
      expect(await showsColour(sheets, '#ff00ff')).toBe(true)
      expect(await showsColour(sheets, '#00ffff')).toBe(false)
    })

    it('takes a GIF that holds the same frame for a while', async () => {
      const res = await post(reorderGif(await animation(RGB), [0, 1, 1, 1, 2, 2]), 'image/gif')
      expect(res.status).toBe(200)
      expect((await sharp(mocks.uploads[0].bytes).metadata()).delay).toEqual([80, 240, 160])
    })

    it('treats a GIF whose frames are all the same as a still picture', async () => {
      expect((await post(reorderGif(await animation(RGB), [0, 0, 0]), 'image/gif')).status).toBe(200)
      expect(mocks.moderateImage).toHaveBeenCalledTimes(1)
      expect(mocks.moderateAnimation).not.toHaveBeenCalled()
    })

    it('never stores one that is refused, or that could not be checked', async () => {
      const gif = await animation(RGB)
      mocks.moderateAnimation.mockRejectedValueOnce(new mocks.ModerationUnavailableError('down'))
      expect((await post(gif, 'image/gif')).status).toBe(503)
      mocks.moderateAnimation.mockResolvedValueOnce({ allowed: false, category: 'sexual', reason: 'nudity' })
      expect((await post(gif, 'image/gif')).status).toBe(422)
      expect(mocks.uploads).toHaveLength(0)
      expect(mocks.upserts.at(-1)).toMatchObject({ status: 'blocked', category: 'sexual' })
    })

    it('says so when one is too long or too large to process', async () => {
      const long = await animation(
        Array.from({ length: 301 }, (_, i) => (i % 2 ? '#202020' : '#e0e0e0')),
        { width: 8, height: 8 },
      )
      const huge = await animation(Array.from({ length: 45 }, (_, i) => RGB[i % 3]), { format: 'webp' })
      huge.writeUIntLE(2_999, 24, 3) // 45 frames of 3,000 × 3,000: 405 million pixels
      huge.writeUIntLE(2_999, 27, 3)
      for (const gif of [long, huge]) {
        const res = await post(gif, 'image/gif')
        expect(res.status).toBe(413)
        expect((await res.json()).error).toMatch(/too long or too large/)
      }
      expect(mocks.moderateAnimation).not.toHaveBeenCalled()
    })

    it('stays still as a profile picture', async () => {
      mocks.acct = { ...mocks.acct, handle: 'cain' }
      const res = await post(await animation(RGB), 'image/gif', '?for=profile')
      expect(await res.json()).toMatchObject({ ok: true, width: 400, height: 400 })
      expect((await sharp(mocks.uploads[0].bytes).metadata()).pages).toBeUndefined()
      expect(mocks.moderateImage).toHaveBeenCalledTimes(1)
    })
  })

  describe('?for=profile', () => {
    it('stores a 400×400 square for a handle owner, after the same safety check', async () => {
      mocks.acct = { ...mocks.acct, handle: 'cain' }
      const res = await post(await phonePhoto(), 'image/jpeg', '?for=profile')
      expect(res.status).toBe(200)
      expect(await res.json()).toMatchObject({ ok: true, width: 400, height: 400 })
      expect(await sharp(mocks.uploads[0].bytes).metadata()).toMatchObject({ width: 400, height: 400 })
      expect(mocks.moderateImage).toHaveBeenCalledTimes(1)
    })

    it('refuses an account with no handle before touching the picture', async () => {
      mocks.acct = { ...mocks.acct, handle: null }
      const res = await post(await phonePhoto(), 'image/jpeg', '?for=profile')
      expect(res.status).toBe(403)
      expect(mocks.moderateImage).not.toHaveBeenCalled()
      expect(mocks.uploads).toHaveLength(0)
    })

    it('leaves ordinary pictures open to accounts without a handle', async () => {
      mocks.acct = { ...mocks.acct, handle: null }
      expect((await post(await phonePhoto())).status).toBe(200)
    })
  })
})
