// @vitest-environment node
import { describe, it, expect, vi, afterEach } from 'vitest'
import sharp from 'sharp'
import { isAnimatedImage } from '@/lib/isAnimatedImage'
import { prepareUpload } from '@/components/feed/useComposerImages'
import { animation } from '../helpers/animation'

const RGB = ['#ff0000', '#00ff00', '#0000ff']

describe('isAnimatedImage', () => {
  it.each(['gif', 'webp'])('spots a moving %s', async (format) => {
    expect(isAnimatedImage(await animation(RGB, { format }))).toBe(true)
  })

  it.each(['gif', 'webp', 'png', 'jpeg'])('leaves a still %s alone', async (format) => {
    const still = await sharp({ create: { width: 50, height: 40, channels: 4, background: '#2878c8' } })
      .toFormat(format)
      .toBuffer()
    expect(isAnimatedImage(still)).toBe(false)
  })

  it('copes with empty, cut-off and nonsense files', async () => {
    const gif = await animation(RGB)
    for (let n = 0; n < gif.length; n += 7) expect(typeof isAnimatedImage(gif.subarray(0, n))).toBe('boolean')
    expect(isAnimatedImage(new Uint8Array())).toBe(false)
    expect(isAnimatedImage(new TextEncoder().encode('GIF89a but not really a picture'))).toBe(false)
  })
})

describe('prepareUpload with a moving picture', () => {
  const MB = 1024 * 1024
  // Padding after the end marker: a big file, still a real animation.
  const gifOf = async (size) => {
    const gif = await animation(RGB)
    return new File([gif, new Uint8Array(Math.max(0, size - gif.length))], 'a.gif', { type: 'image/gif' })
  }

  it.each([1, 3.8, 12, 15])('sends a %s MB GIF untouched, so it keeps moving', async (mb) => {
    const file = await gifOf(mb * MB)
    expect(await prepareUpload(file)).toBe(file)
  })

  afterEach(() => vi.unstubAllGlobals())

  it('redraws a big one as a still JPEG when it is a profile picture', async () => {
    vi.stubGlobal('Image', class {
      naturalWidth = 300
      naturalHeight = 200
      set src(_) {
        queueMicrotask(() => this.onload())
      }
    })
    const ctx = { fillRect() {}, drawImage: vi.fn() }
    vi.stubGlobal('document', {
      createElement: () => ({ getContext: () => ctx, toBlob: (done, type) => done(new Blob(['x'], { type })) }),
    })
    const sent = await prepareUpload(await gifOf(5 * MB), { forProfile: true })
    expect(sent.type).toBe('image/jpeg')
    expect(ctx.drawImage).toHaveBeenCalled()
  })

  it('refuses a GIF over 15 MB with a reason, instead of quietly freezing it', async () => {
    await expect(prepareUpload(await gifOf(15 * MB + 1))).rejects.toThrow('That GIF is too big (15 MB max)')
  })
})
