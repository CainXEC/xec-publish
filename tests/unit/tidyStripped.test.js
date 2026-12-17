import { describe, expect, it } from 'vitest'
import { tidyStripped } from '@/lib/tidyStripped'
import { FEED_MAX_CHARS } from '@/lib/feedPricing'
import { tokenizeContent } from '@/lib/contentLinks'

describe('tidyStripped', () => {
  it('drops trailing spaces, extra blank lines and loose ends', () => {
    expect(tidyStripped('  one  \n \n\n\t\ntwo \r\n  three  ')).toBe('one\n\ntwo\n  three')
    expect(tidyStripped(' \n ')).toBe('')
  })

  it('leaves spacing inside a line alone', () => {
    expect(tidyStripped('a  b\n    indented')).toBe('a  b\n    indented')
  })
})

// These took ~150ms each when the patterns were quadratic; now well under 10ms.
it('a full-length post of one repeated character is quick to render', () => {
  const start = performance.now()
  tidyStripped('a' + ' '.repeat(FEED_MAX_CHARS) + 'b')
  tokenizeContent('a'.repeat(FEED_MAX_CHARS))
  tokenizeContent('a-'.repeat(FEED_MAX_CHARS / 2))
  expect(performance.now() - start).toBeLessThan(150)
})
