import { describe, expect, it } from 'vitest'
import { articlePreview } from '@/lib/articlePreview'

describe('articlePreview', () => {
  it('prints a short opening as it is', () => {
    expect(articlePreview("Let's dive in...")).toBe("Let's dive in...")
  })

  it('has nothing to print for an empty teaser', () => {
    expect(articlePreview(null)).toBe(null)
    expect(articlePreview('   ')).toBe(null)
  })

  it('never ends mid-word when the stored teaser was cut at 300', () => {
    const stored = 'the quick brown fox jumps over the lazy dog '.repeat(10).slice(0, 300)
    expect(stored.endsWith('lazy dog')).toBe(false)
    const out = articlePreview(stored)
    expect(out.endsWith('…')).toBe(true)
    const lastWord = out.slice(0, -1).split(' ').pop()
    expect('the quick brown fox jumps over lazy dog'.split(' ')).toContain(lastWord)
  })

  it('leaves a full-length teaser alone when it happens to end a sentence', () => {
    const stored = `${'a word '.repeat(50).slice(0, 298)}d.`
    expect(stored).toHaveLength(300)
    expect(articlePreview(stored).endsWith('d.')).toBe(true)
  })

  it('drops pasted links', () => {
    expect(
      articlePreview('Stone Man Lost Wallet has eCash XEC too https://x.com/a/status/1 nice'),
    ).toBe('Stone Man Lost Wallet has eCash XEC too nice')
  })

  it('prints nothing when the link was all there was', () => {
    expect(articlePreview('https://cashtab.com/#/token/b87eba9f30087b986a4134088465e875')).toBe(null)
    expect(articlePreview('Previous Chapter: https://www.proofofwriting.com/posts/id-chapter-1')).toBe(null)
  })

  it('decodes HTML entities', () => {
    expect(articlePreview('Cats &amp; dogs &quot;agree&quot;')).toBe('Cats & dogs "agree"')
  })

  it('drops half an emoji left by the cut', () => {
    const stored = `${'word '.repeat(60).slice(0, 299)}${'😀'[0]}`
    expect(stored).toHaveLength(300)
    expect(articlePreview(stored)).not.toMatch(/[\uD800-\uDFFF]/)
  })
})
