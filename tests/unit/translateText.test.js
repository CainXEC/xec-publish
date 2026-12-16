import { beforeEach, describe, expect, it, vi } from 'vitest'

const reply = vi.hoisted(() => vi.fn())
vi.mock('@anthropic-ai/sdk', () => ({
  default: class {
    messages = { stream: (body) => ({ finalMessage: () => reply(body) }) }
  },
}))

import { looksUntranslated, translateArticleHtml, translatePlain } from '@/lib/translateText'

const says = (text, stop_reason = 'end_turn') => ({
  stop_reason,
  content: [{ type: 'thinking', thinking: '' }, { type: 'text', text }],
})
// The section itself, as opposed to the context sent along with it.
const sectionIn = (body) => body.messages[0].content.match(/<section>\n([\s\S]*)\n<\/section>/)?.[1]
const para = (word) => `<p>${`${word} `.repeat(300).trim()}</p>`
const upper = (html) => html.replace(/(^|>)([^<]+)/g, (_, gt, t) => gt + t.toUpperCase())

beforeEach(() => {
  reply.mockReset()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

describe('translateArticleHtml', () => {
  const article = para('uno') + para('dos') + para('tres') + para('cuatro')

  it('translates every section and puts them back in order', async () => {
    reply.mockImplementation(async (body) => {
      const section = sectionIn(body)
      // The first section finishes last.
      await new Promise((r) => setTimeout(r, section.includes('uno') ? 20 : 1))
      return says(upper(section))
    })
    const out = await translateArticleHtml(article, 'English', 'T')
    expect(reply.mock.calls.length).toBeGreaterThan(1)
    expect(out).toEqual({ html: upper(article), complete: true })
  })

  it('leaves a section that fails in its original language, and says so', async () => {
    reply.mockImplementation(async (body) => {
      const section = sectionIn(body)
      return section.includes('dos') ? says('', 'refusal') : says(upper(section))
    })
    const out = await translateArticleHtml(article, 'English')
    expect(out.complete).toBe(false)
    expect(out.html).toContain('CUATRO')
    expect(out.html).toContain('dos dos')
  })

  it('never passes off a reply that was cut short as a translation', async () => {
    reply.mockResolvedValue(says('<p>HALF', 'max_tokens'))
    await expect(translateArticleHtml(article, 'English')).rejects.toThrow('max_tokens')
  })

  it('asks again when a section comes back untranslated', async () => {
    reply
      .mockImplementationOnce(async (body) => says(sectionIn(body)))
      .mockImplementation(async (body) => says(upper(sectionIn(body))))
    const out = await translateArticleHtml(para('uno'), 'English')
    expect(reply).toHaveBeenCalledTimes(2)
    expect(out.html).toBe(upper(para('uno')))
  })

  it('never shows the model\'s own remarks in place of the article', async () => {
    reply
      .mockImplementationOnce(async (body) => says(sectionIn(body)))
      .mockResolvedValue(says('This section is already in English.'))
    const out = await translateArticleHtml(para('one'), 'English')
    expect(out.html).toBe(para('one'))
  })

  it('accepts a section already in the target language', async () => {
    reply.mockImplementation(async (body) => says(sectionIn(body)))
    const out = await translateArticleHtml(para('one'), 'English')
    expect(reply).toHaveBeenCalledTimes(2)
    expect(out).toEqual({ html: para('one'), complete: true })
  })

  it('returns embeds untouched without asking the model about them', async () => {
    const embed = '<div class="xembed-slot" data-x-id="123"></div>'
    reply.mockResolvedValue(says('<p>hello</p>'))
    const out = await translateArticleHtml(`<p>hola</p>${embed}`, 'English')
    expect(reply).toHaveBeenCalledTimes(1)
    expect(out.html).toBe(`<p>hello</p>${embed}`)
  })
})

it('never shows the model the key of a gift link, and gives it back intact', async () => {
  const gift = 'https://egift.cash/fir/#1.0.Aa0-_bCdEfGhIjKlMnOpQr.fir'
  const asked = () => JSON.stringify(reply.mock.calls)

  reply.mockResolvedValue(says('Enjoy: https://egift.cash/1'))
  expect(await translatePlain(`Disfruta: ${gift}`, 'English')).toBe(`Enjoy: ${gift}`)

  // A card inside a block with words goes to the model along with that block.
  const item = (text, href) => `<ul><li><p>${text}</p><div class="egift-slot" data-egift="${href}"></div></li></ul>`
  reply.mockResolvedValue(says(item('for you', 'https://egift.cash/1')))
  const out = await translateArticleHtml(item('para ti', gift), 'English')
  expect(out.html).toBe(item('for you', gift))
  expect(asked()).not.toContain('Aa0-_bCdEfGhIjKlMnOpQr')
})

describe('translatePlain', () => {
  it('returns the reply text', async () => {
    reply.mockResolvedValue(says('usa inglés'))
    expect(await translatePlain('use English', 'Spanish')).toBe('usa inglés')
  })

  it('throws when the model declines', async () => {
    reply.mockResolvedValue(says('', 'refusal'))
    await expect(translatePlain('x', 'Spanish')).rejects.toThrow('refusal')
  })
})

describe('looksUntranslated', () => {
  it('spots a section that came back word for word', () => {
    const html = '<p>可以這樣想像：</p><p>今天的資源夠不夠？</p>'
    expect(looksUntranslated(html, html)).toBe(true)
  })
  it('spots one where only the opening was translated', () => {
    expect(
      looksUntranslated('<p>Hola a todos</p><p>Esto sigue igual</p>', '<p>Hi all</p><p>Esto sigue igual</p>'),
    ).toBe(true)
  })
  it('ignores names and numbers that rightly stay the same', () => {
    const row = (label) => `<tr><td>Supabase</td><td>25</td><td>${label}</td></tr>`
    expect(
      looksUntranslated(row('el coste mensual de la base'), row('the monthly cost of the database')),
    ).toBe(false)
  })
})
