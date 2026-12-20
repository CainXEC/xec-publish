import { describe, it, expect } from 'vitest'
import {
  FEED_MIN_XEC,
  FEED_MAX_CHARS,
  COMMENT_MAX_CHARS,
  FEED_YOUTUBE_SURCHARGE_XEC,
  FEED_X_EMBED_SURCHARGE_XEC,
  FEED_IMAGE_SURCHARGE_XEC,
  countChars,
  priceFeedPost,
} from '@/lib/feedPricing'
import { withImageMarkers } from '@/lib/feedImages'

describe('countChars', () => {
  it('counts by Unicode code point, not UTF-16 units', () => {
    expect(countChars('abc')).toBe(3)
    expect(countChars('😀')).toBe(1) // one code point, two UTF-16 units
    expect(countChars('a😀b')).toBe(3)
  })

  it('returns 0 for non-strings', () => {
    expect(countChars(null)).toBe(0)
    expect(countChars(undefined)).toBe(0)
    expect(countChars(123)).toBe(0)
  })
})

describe('priceFeedPost', () => {
  it('rejects empty or whitespace-only content', () => {
    expect(priceFeedPost('')).toEqual({ ok: false, error: 'Post cannot be empty', chars: 0 })
    const spaces = priceFeedPost('   ')
    expect(spaces.ok).toBe(false)
    expect(spaces.chars).toBe(3)
  })

  it('charges the 100 XEC floor for short posts', () => {
    expect(priceFeedPost('hi')).toEqual({ ok: true, chars: 2, pollChars: 0, costXec: FEED_MIN_XEC, youtube: false, xEmbed: false, images: 0 })
  })

  it('charges 1 XEC per character above the floor', () => {
    const content = 'x'.repeat(150)
    expect(priceFeedPost(content)).toEqual({ ok: true, chars: 150, pollChars: 0, costXec: 150, youtube: false, xEmbed: false, images: 0 })
  })

  it('accepts a post exactly at the cap', () => {
    const atCap = 'x'.repeat(FEED_MAX_CHARS)
    expect(priceFeedPost(atCap, { action: 'post' })).toEqual({
      ok: true,
      chars: FEED_MAX_CHARS,
      pollChars: 0,
      costXec: FEED_MAX_CHARS,
      youtube: false,
      xEmbed: false,
      images: 0,
    })
  })

  it('rejects a post one character over the cap', () => {
    const over = 'x'.repeat(FEED_MAX_CHARS + 1)
    const res = priceFeedPost(over, { action: 'post' })
    expect(res.ok).toBe(false)
    expect(res.chars).toBe(FEED_MAX_CHARS + 1)
    expect(res.error).toMatch(/exceeds/i)
  })

  it('gives every kind of feed post the same cap, in both client and server form', () => {
    for (const action of ['post', 'reply', 'quote', 1, 2, 3]) {
      expect(priceFeedPost('x'.repeat(10000), { action }).costXec).toBe(10000)
      expect(priceFeedPost('x'.repeat(10001), { action }).ok).toBe(false)
    }
  })

  it('keeps article comments (no action) at their own, shorter cap', () => {
    expect(priceFeedPost('x'.repeat(COMMENT_MAX_CHARS)).ok).toBe(true)
    expect(priceFeedPost('x'.repeat(COMMENT_MAX_CHARS + 1))).toMatchObject({
      ok: false,
      error: 'Post exceeds 2,000 characters',
    })
  })
})

describe('priceFeedPost — poll choices', () => {
  it('bills the poll choices on top of the question (accepts strings or {text})', () => {
    const q = 'x'.repeat(120) // above the 100 floor so additions are visible
    const opts = ['Yes', 'Nope', 'Maybe'] // 3 + 4 + 5 = 12 chars
    expect(priceFeedPost(q, { action: 'post', pollOptions: opts }).costXec).toBe(120 + 12)
    // Same total whether options are plain strings or the stored {text} shape.
    const objOpts = opts.map((text) => ({ text }))
    expect(priceFeedPost(q, { action: 'post', pollOptions: objOpts }).costXec).toBe(120 + 12)
  })

  it('reports pollChars and leaves the body `chars` (counter) unchanged', () => {
    const r = priceFeedPost('x'.repeat(120), { action: 'post', pollOptions: ['ab', 'cde'] })
    expect(r.chars).toBe(120) // body only — the composer counter
    expect(r.pollChars).toBe(5) // 2 + 3
    expect(r.costXec).toBe(125)
  })

  it('counts poll characters toward the 100 XEC floor', () => {
    // Short question + short options still stays at the floor.
    expect(priceFeedPost('Best?', { action: 'post', pollOptions: ['A', 'B'] }).costXec).toBe(FEED_MIN_XEC)
  })

  it('is a no-op when no poll options are passed (pollChars 0)', () => {
    expect(priceFeedPost('x'.repeat(150), { action: 'post' }).pollChars).toBe(0)
  })
})

describe('priceFeedPost — YouTube surcharge', () => {
  const YT = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
  const base = `Watch this ${YT}` // short, so the char floor (100) applies

  it('adds the flat surcharge to a POST that embeds YouTube', () => {
    const post = priceFeedPost(base, { action: 'post' })
    expect(post.youtube).toBe(true)
    expect(post.costXec).toBe(FEED_MIN_XEC + FEED_YOUTUBE_SURCHARGE_XEC)
  })

  it('adds the surcharge to a QUOTE and to the server FEED_ACTION numbers (1/3)', () => {
    expect(priceFeedPost(base, { action: 'quote' }).costXec).toBe(FEED_MIN_XEC + FEED_YOUTUBE_SURCHARGE_XEC)
    expect(priceFeedPost(base, { action: 1 }).costXec).toBe(FEED_MIN_XEC + FEED_YOUTUBE_SURCHARGE_XEC) // POST
    expect(priceFeedPost(base, { action: 3 }).costXec).toBe(FEED_MIN_XEC + FEED_YOUTUBE_SURCHARGE_XEC) // QUOTE
  })

  it('surcharges a REPLY that embeds YouTube (string + numeric action)', () => {
    expect(priceFeedPost(base, { action: 'reply' }).youtube).toBe(true)
    expect(priceFeedPost(base, { action: 2 }).youtube).toBe(true)
    expect(priceFeedPost(base, { action: 'reply' }).costXec).toBe(
      FEED_MIN_XEC + FEED_YOUTUBE_SURCHARGE_XEC,
    )
  })

  it('does NOT surcharge a comment (no action passed) or a post without a YouTube link', () => {
    expect(priceFeedPost(base).youtube).toBe(false) // comment path passes no action
    expect(priceFeedPost('just text, no video', { action: 'post' }).youtube).toBe(false)
  })

  it('stacks the surcharge on top of the per-character price', () => {
    const long = 'x'.repeat(300) + ` ${YT}`
    const r = priceFeedPost(long, { action: 'post' })
    expect(r.youtube).toBe(true)
    expect(r.costXec).toBe(r.chars + FEED_YOUTUBE_SURCHARGE_XEC)
  })
})

describe('priceFeedPost — X post embed surcharge', () => {
  const X = 'https://x.com/jack/status/20'
  const base = `So true ${X}`

  it('adds the flat surcharge to a post / quote / reply that embeds an X post', () => {
    for (const action of ['post', 'quote', 'reply', 1, 2, 3]) {
      const r = priceFeedPost(base, { action })
      expect(r.xEmbed).toBe(true)
      expect(r.costXec).toBe(FEED_MIN_XEC + FEED_X_EMBED_SURCHARGE_XEC)
    }
  })

  it('does NOT surcharge a comment, a non-post X link, or a lookalike host', () => {
    expect(priceFeedPost(base).xEmbed).toBe(false) // article comment: no action
    expect(priceFeedPost('follow https://x.com/jack', { action: 'post' }).xEmbed).toBe(false)
    expect(priceFeedPost('https://fox.com/a/status/20', { action: 'post' }).xEmbed).toBe(false)
  })

  it('charges both surcharges when a post embeds YouTube AND an X post', () => {
    const r = priceFeedPost(`${base} https://youtu.be/dQw4w9WgXcQ`, { action: 'post' })
    expect(r.youtube).toBe(true)
    expect(r.xEmbed).toBe(true)
    expect(r.costXec).toBe(FEED_MIN_XEC + FEED_YOUTUBE_SURCHARGE_XEC + FEED_X_EMBED_SURCHARGE_XEC)
  })
})

describe('priceFeedPost — pictures', () => {
  const A = 'a'.repeat(64)
  const B = 'b'.repeat(64)
  const words = 'x'.repeat(250)

  it('bills only the written words, plus 1,000 XEC per picture', () => {
    for (const action of ['post', 'quote', 'reply', 1, 2, 3]) {
      const one = priceFeedPost(withImageMarkers(words, [A]), { action })
      expect(one.ok).toBe(true)
      expect(one.chars).toBe(250)
      expect(one.images).toBe(1)
      expect(one.costXec).toBe(250 + 1000)
      const two = priceFeedPost(withImageMarkers(words, [A, B]), { action })
      expect(two.images).toBe(2)
      expect(two.costXec).toBe(250 + 2000)
    }
  })

  it('4 pictures cost 4,000 XEC on top of the words', () => {
    const four = ['1', '2', '3', '4'].map((c) => c.repeat(64))
    const r = priceFeedPost(withImageMarkers(words, four), { action: 'post' })
    expect(r.images).toBe(4)
    expect(r.costXec).toBe(250 + 4 * FEED_IMAGE_SURCHARGE_XEC)
    expect(4 * FEED_IMAGE_SURCHARGE_XEC).toBe(4000)
  })

  it('the same picture 4 times shows 4 times and pays 4,000 XEC', () => {
    const r = priceFeedPost(withImageMarkers(words, [A, A, A, A]), { action: 'post' })
    expect(r.ok).toBe(true)
    expect(r.images).toBe(4)
    expect(r.costXec).toBe(250 + 4000)
  })

  it('a picture-only post pays the minimum plus the fee', () => {
    const r = priceFeedPost(withImageMarkers('', [A]), { action: 'post' })
    expect(r.ok).toBe(true)
    expect(r.chars).toBe(0)
    expect(r.costXec).toBe(FEED_MIN_XEC + FEED_IMAGE_SURCHARGE_XEC)
  })

  it('refuses more than 4 pictures', () => {
    const many = withImageMarkers('hi', ['1', '2', '3', '4', '5'].map((c) => c.repeat(64)))
    const r = priceFeedPost(many, { action: 'post' })
    expect(r.ok).toBe(false)
  })

  it('an article comment pays 1,000 XEC per picture too', () => {
    const r = priceFeedPost(withImageMarkers('hi', [A]))
    expect(r.ok).toBe(true)
    expect(r.images).toBe(1)
    expect(r.chars).toBe(2)
    expect(r.costXec).toBe(FEED_MIN_XEC + FEED_IMAGE_SURCHARGE_XEC)
    const four = priceFeedPost(withImageMarkers('hi', [A, A, B, B]))
    expect(four.images).toBe(4)
    expect(four.costXec).toBe(FEED_MIN_XEC + 4000)
  })

  it('an article comment\'s 2,000-character cap counts only the words', () => {
    const atCap = priceFeedPost(withImageMarkers('y'.repeat(2000), [A, B]))
    expect(atCap.ok).toBe(true)
    expect(atCap.costXec).toBe(2000 + 2000)
    expect(priceFeedPost(withImageMarkers('y'.repeat(2001), [A])).ok).toBe(false)
  })

  it('refuses more than 4 pictures on an article comment', () => {
    const many = withImageMarkers('hi', ['1', '2', '3', '4', '5'].map((c) => c.repeat(64)))
    expect(priceFeedPost(many).ok).toBe(false)
  })

  it('posts without pictures are priced exactly as before', () => {
    const r = priceFeedPost(words, { action: 'post' })
    expect(r.images).toBe(0)
    expect(r.costXec).toBe(250)
  })
})
