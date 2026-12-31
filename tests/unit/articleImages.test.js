import { describe, it, expect } from 'vitest'
import {
  ARTICLE_IMAGE_MAX,
  articleImageHashes,
  articleImageSlotHtml,
  articlePublishFeeXec,
  describeArticleFee,
  hasArticleImages,
  unpaidArticleImages,
  withPaidImages,
} from '@/lib/articleImages'

const A = 'a'.repeat(64)
const B = 'b'.repeat(64)
const C = 'c'.repeat(64)
const slot = articleImageSlotHtml

describe('articleImages', () => {
  it('allows 20 pictures per article', () => {
    expect(ARTICLE_IMAGE_MAX).toBe(20)
  })

  it('writes the canonical placeholder and refuses a bad hash', () => {
    expect(slot(A)).toBe(`<div class="pimg-slot" data-image="${A}"></div>`)
    expect(() => slot('nope')).toThrow()
    expect(() => slot(A.toUpperCase())).toThrow()
  })

  it('reads picture hashes in reading order, repeats kept', () => {
    const html = `<p>one</p>${slot(B)}<p>two</p>${slot(A)}${slot(B)}`
    expect(articleImageHashes(html)).toEqual([B, A, B])
    expect(hasArticleImages(html)).toBe(true)
    expect(articleImageHashes('<p>no pictures</p>')).toEqual([])
    expect(articleImageHashes(null)).toEqual([])
  })

  it('works out which pictures are unpaid — one paid entry per copy', () => {
    const html = `${slot(A)}${slot(B)}${slot(A)}`
    expect(unpaidArticleImages(html, [])).toEqual([A, B, A])
    expect(unpaidArticleImages(html, [A])).toEqual([B, A])
    expect(unpaidArticleImages(html, [A, A, B])).toEqual([])
    // A paid picture the author later removed doesn't pay for a different one.
    expect(unpaidArticleImages(slot(C), [A, B])).toEqual([C])
    expect(unpaidArticleImages(html, null)).toEqual([A, B, A])
  })

  it('prices the first publish at 1,000 + 1,000 per picture', () => {
    expect(articlePublishFeeXec({ publishPaid: false, unpaidCount: 0 })).toBe(1000)
    expect(articlePublishFeeXec({ publishPaid: false, unpaidCount: 3 })).toBe(4000)
    expect(articlePublishFeeXec({ publishPaid: false, unpaidCount: 20 })).toBe(21000)
  })

  it('prices pictures added to a published article at 1,000 each', () => {
    expect(articlePublishFeeXec({ publishPaid: true, unpaidCount: 0 })).toBe(0)
    expect(articlePublishFeeXec({ publishPaid: true, unpaidCount: 2 })).toBe(2000)
  })

  it('adds the fee for a recording, and says so', () => {
    expect(articlePublishFeeXec({ publishPaid: false, unpaidCount: 2, audioFeeXec: 2500 })).toBe(5500)
    expect(articlePublishFeeXec({ publishPaid: true, unpaidCount: 0, audioFeeXec: 2500 })).toBe(2500)
    expect(describeArticleFee({ publishPaid: false, unpaidCount: 0, audioFeeXec: 10_000 })).toBe(
      'Publishing costs 1,000 XEC, plus 10,000 XEC for the recording: 11,000 XEC.',
    )
    expect(describeArticleFee({ publishPaid: true, unpaidCount: 1, audioFeeXec: 2500 })).toMatch(
      /^The picture and the recording you added cost 3,500 XEC\./,
    )
  })

  it('adds what a payment covered to the paid list', () => {
    expect(withPaidImages([A], [B, A])).toEqual([A, B, A])
    expect(withPaidImages(null, [A, 'junk'])).toEqual([A])
  })

  it('says what the payment covers in plain words', () => {
    expect(describeArticleFee({ publishPaid: false, unpaidCount: 0 })).toBe(
      'Publishing costs a one-time 1,000 XEC fee.',
    )
    expect(describeArticleFee({ publishPaid: false, unpaidCount: 2 })).toMatch(
      /1,000 XEC, plus 1,000 XEC for each picture: 3,000 XEC for this article’s 2 pictures/,
    )
    expect(describeArticleFee({ publishPaid: true, unpaidCount: 1 })).toMatch(
      /^The picture you added costs 1,000 XEC\. Readers see it once it’s paid for\.$/,
    )
    expect(describeArticleFee({ publishPaid: true, unpaidCount: 3 })).toMatch(
      /The 3 pictures you added cost 1,000 XEC each: 3,000 XEC/,
    )
  })
})
