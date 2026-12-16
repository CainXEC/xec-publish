import { describe, expect, it } from 'vitest'
import {
  egiftDesign,
  egiftHrefForPost,
  egiftLinkLabel,
  extractEgiftHref,
  labelEgiftLinks,
  shieldEgiftLinks,
  stripEgiftLink,
} from '@/lib/egiftLinks'
import { externalUrlHref, tokenizeUrls } from '@/lib/contentLinks'
import { feedOpenGraphMetadata } from '@/lib/feedOgMetadata'

// Made-up keys, in the shapes egift.cash produces.
const KEY = '1.92.Aa0-_bCdEfGhIjKlMnOpQr.terminal.SGVsbG8.V2hhdD8.Zm9vYmFy-_A.AwA'
const GIFT = `https://egift.cash/terminal/#${KEY}`
const SHORT = 'https://egift.cash/inkwash/#1.0.Aa0-_bCdEfGhIjKlMnOpQr.inkwash'

describe('extractEgiftHref', () => {
  it('returns the exact link, however it sits in the text', () => {
    for (const text of [GIFT, `for you: ${GIFT} 🎉`, `${GIFT}🎉`, `(${GIFT})`, `Take it: ${GIFT}.`, `a\n${GIFT}\nb`]) {
      expect(extractEgiftHref(text)).toBe(GIFT)
    }
    expect(extractEgiftHref(SHORT)).toBe(SHORT)
    expect(extractEgiftHref(`${GIFT} ${SHORT}`)).toBe(GIFT)
  })

  it('tidies the address but never the key', () => {
    expect(extractEgiftHref(`egift.cash/terminal/#${KEY}`)).toBe(GIFT)
    expect(extractEgiftHref(`http://www.eGift.cash/Terminal#${KEY}`)).toBe(GIFT)
    expect(extractEgiftHref(`https://egift.cash/terminal/?ref=x#${KEY}`)).toBe(GIFT)
    expect(extractEgiftHref(`https://egift.cash/#${KEY}`)).toBe(`https://egift.cash/#${KEY}`)
  })

  it('ignores links with no gift in them and lookalike sites', () => {
    for (const text of [
      'https://egift.cash',
      'https://egift.cash/terminal/',
      'https://egift.cash/terminal/#about',
      `https://egift.cash.evil.com/terminal/#${KEY}`,
      `https://notegift.cash/terminal/#${KEY}`,
      `https://egift.com/terminal/#${KEY}`,
      `https://evil.com/?u=https://egift.cash/terminal/#${KEY}`,
      '',
      null,
    ]) {
      expect(extractEgiftHref(text)).toBeNull()
    }
  })

  it('shows no card for a deleted post', () => {
    expect(egiftHrefForPost({ content: GIFT })).toBe(GIFT)
    expect(egiftHrefForPost({ content: GIFT, deleted: true })).toBeNull()
    expect(egiftHrefForPost(null)).toBeNull()
  })
})

it('egiftDesign names the preview picture', () => {
  expect(egiftDesign(GIFT)).toBe('terminal')
  expect(egiftDesign(`https://egift.cash/#${KEY}`)).toBe('terminal')
  expect(egiftDesign('https://egift.cash/terminal/')).toBeNull()
  expect(egiftDesign(null)).toBeNull()
  expect(egiftLinkLabel(GIFT)).toBe('egift.cash/terminal')
  expect(egiftLinkLabel('https://x.com/a')).toBeNull()
})

describe('stripEgiftLink', () => {
  it('removes only the first gift link and tidies up', () => {
    expect(stripEgiftLink(GIFT)).toBe('')
    expect(stripEgiftLink(`Enjoy!\n\n${GIFT}`)).toBe('Enjoy!')
    expect(stripEgiftLink(`${GIFT} and ${SHORT}`)).toBe(`and ${SHORT}`)
  })

  it('leaves other text exactly as it was', () => {
    expect(stripEgiftLink(' hello \n\n\n\n world ')).toBe(' hello \n\n\n\n world ')
    expect(stripEgiftLink(`a ${GIFT} b`, { tidy: false })).toBe('a  b')
  })
})

describe('keeping the key out of other places', () => {
  it('labels every gift link in previews', () => {
    expect(labelEgiftLinks(`One ${GIFT}, two ${SHORT}.`)).toBe('One 🎁 eGift, two 🎁 eGift.')
    expect(labelEgiftLinks(undefined)).toBe('')
  })

  it('never puts it in a share card', () => {
    const meta = feedOpenGraphMetadata({ post: { txid: 'ab', action: 1, content: `Hi ${GIFT}` }, pageUrl: 'https://x' })
    expect(meta.description).toBe('Hi 🎁 eGift')
    expect(decodeURIComponent(JSON.stringify(meta))).not.toContain(KEY.split('.')[2])
  })

  it('hides it from a translation model and puts it back untouched', () => {
    const source = `Hola ${GIFT} y ${SHORT}`
    const { text, restore } = shieldEgiftLinks(source)
    expect(text).toBe('Hola https://egift.cash/1 y https://egift.cash/2')
    expect(restore('And https://egift.cash/2, hello https://egift.cash/1.')).toBe(`And ${SHORT}, hello ${GIFT}.`)
    const slot = `<div class="egift-slot" data-egift="${GIFT}"></div>`
    expect(shieldEgiftLinks(slot).restore(shieldEgiftLinks(slot).text)).toBe(slot)
    expect(shieldEgiftLinks('https://egift.cash/1').restore('https://egift.cash/1')).toBe('https://egift.cash/1')
  })
})

describe('as a link', () => {
  it('is clickable, key and all', () => {
    expect(externalUrlHref(GIFT)).toBe(GIFT)
    expect(tokenizeUrls(`see ${GIFT}.`)[1]).toEqual({ type: 'extlink', href: GIFT, value: GIFT })
    expect(tokenizeUrls('egift.cash')[0]).toMatchObject({ type: 'extlink', href: 'https://egift.cash/' })
    expect(tokenizeUrls('https://egift.com/a')[0].type).toBe('text')
  })

  it('stops at an emoji', () => {
    expect(tokenizeUrls('go https://egift.cash/mecha/👌 now')).toEqual([
      { type: 'text', value: 'go ' },
      { type: 'extlink', href: 'https://egift.cash/mecha/', value: 'https://egift.cash/mecha/' },
      { type: 'text', value: '👌 now' },
    ])
  })
})
