import { describe, expect, it } from 'vitest'
import { mapWithLimit, splitArticleSections } from '@/lib/articleSections'

const p = (n, fill = 'word ') => `<p>${fill.repeat(Math.ceil(n / fill.length))}</p>`
const joined = (sections) => sections.map((s) => s.html).join('')

describe('splitArticleSections', () => {
  it('joins back into exactly the article it was given', () => {
    const html =
      `<h2>Title</h2>${p(900)}<ul><li>one</li><li>two</li></ul>${p(900)}` +
      `<blockquote><p>quoted</p></blockquote>${p(900)}<p></p>loose text${p(900)}`
    expect(joined(splitArticleSections(html))).toBe(html)
  })

  it('cuts a long article into several sections, never inside a block', () => {
    const html = Array.from({ length: 12 }, () => p(800)).join('')
    const sections = splitArticleSections(html)
    expect(sections.length).toBeGreaterThan(3)
    for (const s of sections) expect(s.html).toMatch(/^<p>.*<\/p>$/)
  })

  it('keeps a short article in one section', () => {
    expect(splitArticleSections(p(300) + p(300))).toHaveLength(1)
  })

  it('leaves one oversized block whole', () => {
    expect(splitArticleSections(p(9000))).toHaveLength(1)
  })

  it('sets embeds aside untranslated, in place', () => {
    const yt =
      '<div class="ytembed"><iframe src="https://www.youtube-nocookie.com/embed/abcdefghijk"></iframe></div>'
    const x = '<div class="xembed-slot" data-x-id="123"></div>'
    const gift = '<div class="egift-slot" data-egift="https://egift.cash/fir/#1.0.AAAA.fir"></div>'
    const html = `<p>before</p>${yt}<p>between</p>${x}${gift}<p>after</p>`
    const sections = splitArticleSections(html)
    expect(joined(sections)).toBe(html)
    expect(sections.filter((s) => !s.translate).map((s) => s.html)).toEqual([yt, x, gift])
  })

  it('has nothing to do for an empty body', () => {
    expect(splitArticleSections('')).toEqual([])
    expect(splitArticleSections(null)).toEqual([])
  })
})

describe('mapWithLimit', () => {
  it('keeps order and never runs more than the limit at once', async () => {
    let running = 0
    let peak = 0
    const out = await mapWithLimit([5, 1, 4, 2, 3], 2, async (n) => {
      peak = Math.max(peak, ++running)
      await new Promise((r) => setTimeout(r, n))
      running -= 1
      return n * 10
    })
    expect(out).toEqual([50, 10, 40, 20, 30])
    expect(peak).toBe(2)
  })
})

describe('splitArticleSections — pictures', () => {
  it('gives a picture its own section that is never translated', () => {
    const pic = `<div class="pimg-slot" data-image="${'a'.repeat(64)}"></div>`
    const sections = splitArticleSections(`<p>one</p>${pic}<p>two</p>`)
    expect(sections).toEqual([
      { html: '<p>one</p>', translate: true },
      { html: pic, translate: false },
      { html: '<p>two</p>', translate: true },
    ])
  })
})
