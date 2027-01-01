import { describe, it, expect } from 'vitest'
import { sanitizePostBodyHtml } from '@/lib/sanitizePostBodyHtml'

describe('sanitizePostBodyHtml', () => {
  it('keeps allowed formatting tags', () => {
    expect(sanitizePostBodyHtml('<p>hi</p>')).toBe('<p>hi</p>')
    expect(sanitizePostBodyHtml('<strong>bold</strong>')).toBe('<strong>bold</strong>')
    expect(sanitizePostBodyHtml('<ul><li>a</li></ul>')).toBe('<ul><li>a</li></ul>')
  })

  it('strips <script> and its payload', () => {
    const out = sanitizePostBodyHtml('<p>hi</p><script>alert(1)</script>')
    expect(out).toContain('<p>hi</p>')
    expect(out.toLowerCase()).not.toContain('script')
    expect(out).not.toContain('alert(1)')
  })

  it('removes event-handler attributes', () => {
    const out = sanitizePostBodyHtml('<p onclick="steal()">hi</p>')
    expect(out).toBe('<p>hi</p>')
    expect(out).not.toContain('onclick')
  })

  it('drops disallowed tags like <img>', () => {
    const out = sanitizePostBodyHtml('<img src=x onerror="alert(1)">')
    expect(out).not.toContain('<img')
    expect(out).not.toContain('onerror')
  })

  it('keeps a safe text-align style but strips other styles', () => {
    const aligned = sanitizePostBodyHtml('<p style="text-align: center">hi</p>')
    expect(aligned).toContain('text-align')

    const colored = sanitizePostBodyHtml('<p style="color: red">hi</p>')
    expect(colored).not.toContain('color')
    expect(colored).toContain('hi')
  })

  it('returns an empty string for non-string input', () => {
    expect(sanitizePostBodyHtml(null)).toBe('')
    expect(sanitizePostBodyHtml(undefined)).toBe('')
    expect(sanitizePostBodyHtml(123)).toBe('')
  })

  describe('anchor policy', () => {
    it('keeps a marked on-site (data-pow) link to a live path', () => {
      const out = sanitizePostBodyHtml('<a data-pow href="/posts/hello">read</a>')
      expect(out).toContain('href="/posts/hello"')
      expect(out).toContain('>read<')
      expect(out).not.toContain('target')
    })

    it('keeps a marked external (data-pow-ext) link and forces safe new-tab attrs', () => {
      const out = sanitizePostBodyHtml(
        '<a data-pow-ext href="https://explorer.e.cash/tx/abc">tx</a>',
      )
      expect(out).toContain('href="https://explorer.e.cash/tx/abc"')
      expect(out).toContain('target="_blank"')
      expect(out).toMatch(/rel="[^"]*noopener[^"]*noreferrer[^"]*"/)
    })

    it('strips the href from a data-pow-ext anchor pointing at a NON-allowed host', () => {
      const out = sanitizePostBodyHtml('<a data-pow-ext href="https://evil.com/x">x</a>')
      expect(out).not.toContain('href')
      expect(out).not.toContain('target')
      expect(out).toContain('>x<')
    })

    it('strips the href from an UNMARKED anchor (a stale/pasted link is inert)', () => {
      const out = sanitizePostBodyHtml('<a href="https://explorer.e.cash/tx/abc">tx</a>')
      expect(out).not.toContain('href')
      expect(out).toContain('>tx<')
    })

    it('sends a link to any other site through /out, with the real site beside it', () => {
      const out = sanitizePostBodyHtml('<a data-pow-out href="https://www.nytimes.com/a?b=1">cashtab.com</a>')
      expect(out).toContain('href="/out?u=https%3A%2F%2Fwww.nytimes.com%2Fa%3Fb%3D1"')
      expect(out).toContain('data-site="nytimes.com"')
      expect(out).toContain('target="_blank"')
      expect(sanitizePostBodyHtml(out)).toBe(out) // stable when re-cleaned (translation)
    })

    it('writes the site name itself, and only when the words do not show it', () => {
      const site = (html) => /data-site="([^"]*)"/.exec(sanitizePostBodyHtml(html))?.[1] ?? null
      expect(site('<a data-pow-out data-site="cashtab.com" href="https://evil.com/x">hi</a>')).toBe('evil.com')
      expect(site('<p data-site="cashtab.com">hi</p>')).toBeNull()
      expect(site('<a data-pow data-pow-out href="/@alice">@alice</a>')).toBeNull()
      expect(site('<a data-pow-out href="https://nytimes.com/a">https://nytimes.com/a</a>')).toBeNull()
      expect(site('<a data-pow-out href="https://nytimes.com.evil.io/a">nytimes.com</a>')).toBe('nytimes.com.evil.io')
      expect(site('<a data-pow-ext href="https://x.com/jack">hi</a>')).toBe('x.com')
    })

    it('drops a refused address, including one wrapped in /out', () => {
      for (const href of ['https://cashtab-wallet.com', '/out?u=javascript%3Aalert(1)', '/out?u=https%3A%2F%2Fcashtab.com.evil.com']) {
        expect(sanitizePostBodyHtml(`<a data-pow-out href="${href}">x</a>`)).toBe('<a>x</a>')
      }
    })

    it('neutralizes a javascript: href even when mis-marked as external', () => {
      const out = sanitizePostBodyHtml('<a data-pow-ext href="javascript:alert(1)">x</a>')
      expect(out.toLowerCase()).not.toContain('javascript:')
      expect(out).not.toContain('href')
    })
  })

  describe('x post embed placeholder', () => {
    it('keeps an xembed-slot div with an all-digit id', () => {
      const html = '<div class="xembed-slot" data-x-id="1585341984679469056"></div>'
      expect(sanitizePostBodyHtml(html)).toBe(html)
    })

    it('drops a non-numeric data-x-id', () => {
      const out = sanitizePostBodyHtml('<div class="xembed-slot" data-x-id="1&quot;><script>"></div>')
      expect(out).not.toContain('data-x-id')
      expect(out).not.toContain('<script')
    })

    it('drops a data-egift that is anything but one gift link', () => {
      const key = '1.8.AAAAAAAAAAAAAAAAAAAAAA.terminal'
      for (const bad of [
        'javascript:alert(1)',
        `https://evil.com/terminal/#${key}`,
        `javascript:alert(1)// https://egift.cash/terminal/#${key}`,
        '',
      ]) {
        const out = sanitizePostBodyHtml(`<div class="egift-slot" data-egift="${bad}"></div>`)
        expect(out).toBe('<div class="egift-slot"></div>')
      }
    })

    it('still strips any other class', () => {
      expect(sanitizePostBodyHtml('<div class="pow-feed">x</div>')).toBe('<div>x</div>')
    })
  })

  describe('youtube embed', () => {
    it('keeps a validated youtube-nocookie iframe in a .ytembed wrapper', () => {
      const out = sanitizePostBodyHtml(
        '<div class="ytembed"><iframe src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ" allow="encrypted-media" allowfullscreen></iframe></div>',
      )
      expect(out).toContain('src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"')
      expect(out).toContain('class="ytembed"')
    })

    it('drops a non-YouTube iframe entirely', () => {
      const out = sanitizePostBodyHtml('<div class="ytembed"><iframe src="https://evil.com/x"></iframe></div>')
      expect(out).not.toContain('<iframe')
      expect(out).not.toContain('evil.com')
    })

    it('drops a javascript: iframe src', () => {
      const out = sanitizePostBodyHtml('<iframe src="javascript:alert(1)"></iframe>')
      expect(out.toLowerCase()).not.toContain('javascript:')
      expect(out).not.toContain('<iframe')
    })

    it('strips a class that is not the embed wrapper', () => {
      const out = sanitizePostBodyHtml('<div class="sneaky">hi</div>')
      expect(out).not.toContain('sneaky')
      expect(out).toContain('hi')
    })
  })
  describe('tables', () => {
    // What the editor's getHTML() emits for a 2×2 table with a header row.
    const EDITOR_TABLE =
      '<table style="min-width: 50px"><colgroup><col style="min-width: 25px"><col style="min-width: 25px"></colgroup>' +
      '<tbody><tr><th colspan="1" rowspan="1"><p>Name</p></th><th colspan="1" rowspan="1"><p>Price</p></th></tr>' +
      '<tr><td colspan="1" rowspan="1"><p>Handle</p></td><td colspan="1" rowspan="1"><p style="text-align: right">10,000 XEC</p></td></tr></tbody></table>'

    it('keeps the table, header and cells, dropping editor-only widths', () => {
      const out = sanitizePostBodyHtml(EDITOR_TABLE)
      expect(out).toContain('<table><tbody><tr><th colspan="1" rowspan="1"><p>Name</p></th>')
      expect(out).toContain('<td colspan="1" rowspan="1"><p style="text-align: right">10,000 XEC</p></td>')
      expect(out).not.toContain('colgroup')
      expect(out).not.toContain('<col')
      expect(out).not.toContain('min-width')
    })

    it('keeps thead/tbody from pasted tables', () => {
      const out = sanitizePostBodyHtml(
        '<table><thead><tr><th>a</th></tr></thead><tbody><tr><td>b</td></tr></tbody></table>',
      )
      expect(out).toBe('<table><thead><tr><th>a</th></tr></thead><tbody><tr><td>b</td></tr></tbody></table>')
    })

    it('keeps only small whole-number spans', () => {
      const out = sanitizePostBodyHtml(
        '<table><tbody><tr><td colspan="2" rowspan="999">a</td><td colspan="x" rowspan="3">b</td></tr></tbody></table>',
      )
      expect(out).toContain('<td colspan="2">a</td>')
      expect(out).toContain('<td rowspan="3">b</td>')
    })

    it('still strips scripts, handlers and unsafe styles inside cells', () => {
      const out = sanitizePostBodyHtml(
        '<table><tbody><tr><td onclick="steal()" style="background:url(x)"><p>hi</p><script>alert(1)</script></td></tr></tbody></table>',
      )
      expect(out).toBe('<table><tbody><tr><td><p>hi</p></td></tr></tbody></table>')
    })
  })
})

describe('sanitizePostBodyHtml — article pictures', () => {
  const A = 'a'.repeat(64)
  const B = 'b'.repeat(64)
  const slot = (h) => `<div class="pimg-slot" data-image="${h}"></div>`
  const imgOf = (out) => [...out.matchAll(/<img src="([^"]+)"/g)].map((m) => m[1])

  it('shows no picture unless the caller vouches for it (fail closed)', () => {
    const out = sanitizePostBodyHtml(`<p>hi</p>${slot(A)}`)
    expect(out).toBe('<p>hi</p>')
  })

  it("'all' turns every placeholder into an image of OUR bucket's file", () => {
    const out = sanitizePostBodyHtml(`<p>hi</p>${slot(A)}`, { images: 'all' })
    expect(out).toContain(`<div class="pimg-slot" data-image="${A}"><img src="`)
    expect(imgOf(out)).toHaveLength(1)
    expect(imgOf(out)[0]).toMatch(new RegExp(`/storage/v1/object/public/feed-images/${A}\\.webp$`))
    expect(out).toContain('loading="lazy"')
  })

  it('a paid list shows only paid pictures, one copy per entry, in reading order', () => {
    const html = `${slot(A)}<p>x</p>${slot(B)}${slot(A)}`
    expect(imgOf(sanitizePostBodyHtml(html, { images: [] }))).toHaveLength(0)
    const one = sanitizePostBodyHtml(html, { images: [A] })
    expect(imgOf(one)).toHaveLength(1)
    expect(one.indexOf(A)).toBeLessThan(one.indexOf('<p>x</p>'))
    expect(one).not.toContain(B)
    expect(imgOf(sanitizePostBodyHtml(html, { images: [A, A, B] }))).toHaveLength(3)
  })

  it('never lets an author-written <img> through, even one pointing at our bucket', () => {
    const ours = `https://x.supabase.co/storage/v1/object/public/feed-images/${A}.webp`
    const out = sanitizePostBodyHtml(`<p>hi</p><img src="${ours}"><p><img src="${ours}"></p>`, {
      images: 'all',
    })
    expect(out).not.toContain('<img')
  })

  it('drops a placeholder with a bad hash, and data-image anywhere else', () => {
    expect(sanitizePostBodyHtml('<div class="pimg-slot" data-image="zz"></div>', { images: 'all' })).toBe('')
    const out = sanitizePostBodyHtml(`<p data-image="${A}">words</p>`, { images: 'all' })
    expect(out).toBe('<p>words</p>')
  })

  it('accepts attributes in any order and drops anything inside the placeholder', () => {
    const out = sanitizePostBodyHtml(
      `<div data-image="${A}" style="text-align:center" class="pimg-slot"><img src="https://evil.example/x.png"><b>junk</b></div>`,
      { images: [A] },
    )
    expect(imgOf(out)).toHaveLength(1)
    expect(out).not.toContain('evil.example')
    expect(out).not.toContain('junk')
    expect(out).not.toContain('style')
  })

  it('text that merely spells out a placeholder never becomes an image', () => {
    const fake = `<div class="pimg-slot" data-image="${A}"></div>`
    const out = sanitizePostBodyHtml(`<p title='${fake}'>a</p><p>${fake.replace(/</g, '&lt;')}</p>`, {
      images: 'all',
    })
    expect(out).not.toContain('<img')
  })

  it('re-sanitizing rendered output with the same pictures is stable (translation)', () => {
    const first = sanitizePostBodyHtml(`<p>hi</p>${slot(A)}${slot(B)}`, { images: [A] })
    const again = sanitizePostBodyHtml(first, { images: [A] })
    expect(again).toBe(first)
    expect(sanitizePostBodyHtml(first)).toBe('<p>hi</p>')
  })
})
