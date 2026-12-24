import { describe, it, expect } from 'vitest'
import { readdirSync } from 'node:fs'
import path from 'node:path'
import { articleTextWithoutLink, extractArticleRef } from '@/lib/articleLinks'

const SITE = 'https://www.proofofwriting.com'
const LEGACY_CARD = { legacy: true }

describe('extractArticleRef', () => {
  it('finds current articles at /posts/<slug>, absolute or root-relative', () => {
    expect(extractArticleRef(`read ${SITE}/posts/my-slug?x=1`)).toEqual({ slug: 'my-slug', legacy: false })
    expect(extractArticleRef('/posts/my-slug.')).toEqual({ slug: 'my-slug', legacy: false })
  })

  it('finds archive articles at the site root', () => {
    const slug = 'a-not-so-great-start-to-2026-for-me'
    expect(extractArticleRef(`How it started.\n\n${SITE}/${slug}`)).toEqual({ slug, legacy: true })
    expect(extractArticleRef('see proofofwriting.com/26, still true')).toEqual({ slug: '26', legacy: true })
    expect(extractArticleRef(`${SITE}/26/?ref=x#top`)).toEqual({ slug: '26', legacy: true })
  })

  it('prefers a /posts/ link over a root one', () => {
    expect(extractArticleRef(`${SITE}/26 and ${SITE}/posts/new`)).toEqual({ slug: 'new', legacy: false })
  })

  it('ignores profiles, site pages, deeper paths, the home page and other sites', () => {
    for (const text of [
      `${SITE}/@cain`,
      `${SITE}/marketplace`,
      `${SITE}/search?q=cain`,
      `${SITE}/f/bitcoin`,
      `${SITE}/feed/${'a'.repeat(64)}`,
      SITE,
      `${SITE}/`,
      'https://example.com/26',
      'https://x.com/26',
      'we split it 1/2 and /26 is not a link',
      '',
      null,
    ]) {
      expect(extractArticleRef(text)).toBeNull()
    }
  })

  it('looks past a site page to the article after it', () => {
    expect(extractArticleRef(`${SITE}/marketplace then ${SITE}/26`)).toEqual({ slug: '26', legacy: true })
  })

  it('knows every page folder in app/, so a new page is never mistaken for an article', () => {
    const folders = readdirSync(path.resolve(__dirname, '../../app'), { withFileTypes: true })
      .filter((d) => d.isDirectory() && /^[a-z]/i.test(d.name))
      .map((d) => d.name)
    expect(folders.length).toBeGreaterThan(5)
    for (const name of folders) expect([name, extractArticleRef(`${SITE}/${name}`)]).toEqual([name, null])
  })
})

describe('articleTextWithoutLink', () => {
  it('hides an archive link only once its card is there', () => {
    const text = `How it started.\n\n${SITE}/26`
    expect(articleTextWithoutLink(text)).toBe(text)
    expect(articleTextWithoutLink(text, null)).toBe(text)
    expect(articleTextWithoutLink(text, LEGACY_CARD)).toBe('How it started.')
  })

  it('removes just that link, leaving the words and other links around it', () => {
    expect(articleTextWithoutLink(`Before ${SITE}/26.\nAfter ${SITE}/marketplace`, LEGACY_CARD)).toBe(
      `Before\nAfter ${SITE}/marketplace`,
    )
    expect(articleTextWithoutLink(`${SITE}/marketplace\nproofofwriting.com/26`, LEGACY_CARD)).toBe(
      `${SITE}/marketplace`,
    )
  })

  it('still always hides a /posts/ link, and leaves ordinary text alone', () => {
    expect(articleTextWithoutLink(`New one: ${SITE}/posts/my-slug`)).toBe('New one:')
    expect(articleTextWithoutLink('no links here', LEGACY_CARD)).toBe('no links here')
    expect(articleTextWithoutLink(undefined)).toBe('')
  })
})
