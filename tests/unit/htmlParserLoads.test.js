// The server's HTML parser has to load the way Vercel loads it, and survive the
// input its pinned version is known to choke on.
import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { transformArticleBodyLinks, restoreArticleBodyForEditing } from '@/lib/articleBodyLinks'
import { splitArticleSections } from '@/lib/articleSections'
import { sanitizePostBodyHtml } from '@/lib/sanitizePostBodyHtml'
import { wellFormed } from '@/lib/wellFormed'

// Vercel's Node refuses require() of ESM-only packages; a plain local Node allows
// it. A newer jsdom passes every other test and then breaks every article page.
it.each(['jsdom', 'isomorphic-dompurify'])('%s loads under the runtime flags Vercel uses', (name) => {
  const run = () =>
    execFileSync(
      process.execPath,
      ['--no-experimental-require-module', '--no-experimental-detect-module', '-e', `require('${name}')`],
      { stdio: 'pipe', env: { ...process.env, NODE_OPTIONS: '' } },
    )
  expect(run).not.toThrow()
})

describe('stray halves of emoji-style characters (GHSA-wp8c-jm64-5g84)', () => {
  const BAD = '<p>before \uDC00\uDC00 after</p>'
  const SAFE = '<p>before \uFFFD\uFFFD after</p>'

  it('are replaced exactly as saving to UTF-8 would, leaving real emoji alone', () => {
    for (const text of [BAD, '\uD83D', 'x\uDD25\uD83D', 'fire 🔥 family 👩‍👩‍👧 plain']) {
      expect(wellFormed(text)).toBe(Buffer.from(text, 'utf8').toString('utf8'))
    }
  })

  it('never break publishing, editing, translating or showing an article', () => {
    expect(transformArticleBodyLinks(BAD)).toBe(SAFE)
    expect(sanitizePostBodyHtml(BAD)).toBe(SAFE)
    expect(splitArticleSections(BAD)).toEqual([{ html: SAFE, translate: true }])
    expect(restoreArticleBodyForEditing(`${BAD}<div class="ytembed"></div>`)).toBe(`${SAFE}<div class="ytembed"></div>`)
  })
})
