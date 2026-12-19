import { describe, it, expect } from 'vitest'
import { xPostFromOembed, xOembedUrl } from '@/lib/xPostData'

// Shapes copied from real publish.x.com/oembed answers (2026-12-19).
function answer(pBody, { handle = 'someone', name = 'Some One', date = 'December 19, 2026', lang = 'en' } = {}) {
  return {
    url: `https://x.com/${handle}/status/123`,
    author_name: name,
    author_url: `https://x.com/${handle}`,
    html:
      `<blockquote class="twitter-tweet" data-dnt="true"><p lang="${lang}" dir="ltr">${pBody}</p>` +
      `&mdash; ${name} (@${handle}) <a href="https://x.com/${handle}/status/123?ref_src=twsrc%5Etfw">${date}</a></blockquote>\n\n`,
    type: 'rich',
    provider_name: 'X',
    version: '1.0',
  }
}

describe('xPostFromOembed', () => {
  it('reads author, text and date from a plain post', () => {
    const out = xPostFromOembed(answer('hello &amp; welcome'), '123')
    expect(out).toEqual({
      pow_lite: true,
      id_str: '123',
      url: 'https://x.com/someone/status/123',
      lang: 'en',
      user: { name: 'Some One', screen_name: 'someone' },
      segments: [{ text: 'hello & welcome' }],
      date_text: 'December 19, 2026',
      has_media: false,
      truncated: false,
    })
  })

  it('turns <br> into line breaks and decodes entities once', () => {
    const out = xPostFromOembed(answer('one<br><br>two &#39;three&#39; &amp;lt;b&amp;gt; &#x1F4A9;'), '123')
    expect(out.segments).toEqual([{ text: "one\n\ntwo 'three' &lt;b&gt; 💩" }])
  })

  it('keeps mentions, hashtags and cashtags as links without the ref_src tag', () => {
    const out = xPostFromOembed(
      answer(
        'hi <a href="https://x.com/eCash?ref_src=twsrc%5Etfw">@eCash</a> ' +
          '<a href="https://x.com/hashtag/XEC?src=hash&amp;ref_src=twsrc%5Etfw">#XEC</a> ' +
          '<a href="https://x.com/search?q=%24XEC&amp;src=ctag&amp;ref_src=twsrc%5Etfw">$XEC</a>',
      ),
      '123',
    )
    expect(out.segments).toEqual([
      { text: 'hi ' },
      { text: '@eCash', href: 'https://x.com/eCash' },
      { text: ' ' },
      { text: '#XEC', href: 'https://x.com/hashtag/XEC?src=hash' },
      { text: ' ' },
      { text: '$XEC', href: 'https://x.com/search?q=%24XEC&src=ctag' },
    ])
  })

  it('drops pic.twitter.com links and flags the media instead', () => {
    const out = xPostFromOembed(
      answer('look at this <a href="https://t.co/AbC123">pic.twitter.com/AbC123</a>'),
      '123',
    )
    expect(out.segments).toEqual([{ text: 'look at this' }])
    expect(out.has_media).toBe(true)
  })

  it('drops the "… t.co" tail of a cut-off post and marks it truncated', () => {
    const out = xPostFromOembed(
      answer('a long thought that goes on… <a href="https://t.co/RyxT2E2DL4">https://t.co/RyxT2E2DL4</a>'),
      '123',
    )
    expect(out.segments).toEqual([{ text: 'a long thought that goes on…' }])
    expect(out.truncated).toBe(true)
  })

  it('handles a cut-off post that also has media', () => {
    const out = xPostFromOembed(
      answer(
        'the best eCash… <a href="https://t.co/McICMehjaz">https://t.co/McICMehjaz</a> ' +
          '<a href="https://t.co/KFBcyKaxph">pic.twitter.com/KFBcyKaxph</a>',
      ),
      '123',
    )
    expect(out.segments).toEqual([{ text: 'the best eCash…' }])
    expect(out.truncated).toBe(true)
    expect(out.has_media).toBe(true)
  })

  it('keeps an ordinary t.co link that is not a cut-off tail', () => {
    const out = xPostFromOembed(answer('Join <a href="https://t.co/IDomDHw8db">https://t.co/IDomDHw8db</a> 💙'), '123')
    expect(out.segments).toEqual([
      { text: 'Join ' },
      { text: 'https://t.co/IDomDHw8db', href: 'https://t.co/IDomDHw8db' },
      { text: ' 💙' },
    ])
    expect(out.truncated).toBe(false)
  })

  it('never passes a non-http link through', () => {
    const out = xPostFromOembed(answer('<a href="javascript:alert(1)">click</a>'), '123')
    expect(out.segments).toEqual([{ text: 'click' }])
  })

  it('strips any markup and swaps raw angle brackets for lookalikes', () => {
    const out = xPostFromOembed(answer('a <b>bold</b> <img src=x onerror=alert(1)> &lt;script&gt;'), '123')
    expect(out.segments).toEqual([{ text: 'a bold  ‹script›' }])
  })

  it('rejects answers that are not a usable X post', () => {
    expect(xPostFromOembed(null, '123')).toBeNull()
    expect(xPostFromOembed({ ...answer('x'), html: 123 }, '123')).toBeNull()
    expect(xPostFromOembed({ ...answer('x'), author_url: 'https://evil.com/someone' }, '123')).toBeNull()
    expect(xPostFromOembed({ ...answer('x'), author_url: 'https://x.com/not/a-handle' }, '123')).toBeNull()
    expect(xPostFromOembed({ ...answer('x'), html: '<blockquote>no paragraph</blockquote>' }, '123')).toBeNull()
    expect(xPostFromOembed({ ...answer('x'), html: 'x'.repeat(20001) }, '123')).toBeNull()
    expect(xPostFromOembed(answer('x'), 'not-an-id')).toBeNull()
  })

  it('falls back to the handle when there is no author name', () => {
    const out = xPostFromOembed({ ...answer('x'), author_name: '' }, '123')
    expect(out.user).toEqual({ name: 'someone', screen_name: 'someone' })
  })

  it('builds the official oEmbed URL', () => {
    expect(xOembedUrl('123')).toBe(
      'https://publish.x.com/oembed?url=https%3A%2F%2Fx.com%2Fi%2Fstatus%2F123&omit_script=1&dnt=true&lang=en',
    )
  })
})
