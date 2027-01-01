import { describe, it, expect } from 'vitest'
import { powInternalHref, tokenizeContent } from '@/lib/contentLinks'
import { checkOutboundUrl, isBlockedSite, isLookalikeHost, outHref, unwrapOutHref } from '@/lib/outboundLinks'

const reason = (url) => checkOutboundUrl(url).reason ?? 'ok'

describe('checkOutboundUrl', () => {
  it('accepts ordinary addresses and knows the trusted ones', () => {
    expect(checkOutboundUrl('https://www.nytimes.com/a')).toMatchObject({ ok: true, host: 'www.nytimes.com', trusted: false })
    expect(checkOutboundUrl('https://explorer.e.cash/tx/1')).toMatchObject({ ok: true, trusted: true })
  })

  it('refuses anything that is not a plain web address', () => {
    for (const url of [
      '', 'nytimes.com', 'javascript:alert(1)', 'data:text/html,x', 'ftp://a.com', 'https://localhost/x',
      'https://127.0.0.1', 'https://2130706433', 'https://[::1]/', 'https://a.com:8080', 'https://cashtab.com@evil.com',
      'https://proofofwriting.com/posts/x', `https://a.com/${'x'.repeat(2000)}`,
    ]) expect(reason(url), url).toBe('invalid')
  })

  it('refuses link shorteners', () => {
    expect(reason('https://bit.ly/abc')).toBe('shortener')
    expect(reason('https://www.tinyurl.com/abc')).toBe('shortener')
  })
})

describe('isLookalikeHost', () => {
  it('catches names imitating Cashtab, e.cash, eGift and us', () => {
    for (const host of [
      'cashtab-wallet.com', 'cash-tab.com', 'cashtab.com.evil.io', 'cashtabs.io', 'ca5htab.com', 'cashtob.com', 'casthab.com',
      'login-cashtb.net', 'e.cash.evil.com', 'e-cash.org', 'ecash-wallet.com', '3cash-claim.com', 'egift-cash.com',
      'proof-of-writing.com', 'pr00fofwriting.com', 'proofofwritng.com', new URL('https://cаshtab.com').hostname,
      new URL('https://е.cash').hostname,
    ]) expect(isLookalikeHost(host), host).toBe(true)
  })

  it('leaves real sites alone', () => {
    for (const host of [
      'nytimes.com', 'bitcoinabc.org', 'ecash.community', 'ecashskill.vercel.app', 'cash.app', 'cashtable.com', 'cashtag.com',
      'github.com', 'en.wikipedia.org', 'coinbase.com', 'writing.com', 'proofofwork.com', 'castbox.fm', 'münchen.de', 'z.cash',
    ]) expect(isLookalikeHost(host), host).toBe(false)
  })
})

describe('/out', () => {
  it('round-trips an address', () => {
    const url = 'https://a.com/x?y=1&z=2#w'
    expect(unwrapOutHref(outHref(url))).toBe(url)
  })

  it('is not a live link when someone types it: the feed stays trusted-only', () => {
    const typed = 'https://proofofwriting.com/out?u=https%3A%2F%2Fevil.com'
    expect(powInternalHref(typed)).toBeNull()
    expect(tokenizeContent(typed).every((t) => t.type === 'text')).toBe(true)
    expect(tokenizeContent('https://nytimes.com/a').every((t) => t.type === 'text')).toBe(true)
  })

  it('blocks a site and everything under it, and tolerates a missing table', async () => {
    let asked
    const db = (result) => ({ from: () => ({ select: () => ({ in: (_c, names) => ((asked = names), { limit: async () => result }) }) }) })
    expect(await isBlockedSite(db({ data: [{ site: 'evil.com' }] }), 'www.shop.evil.com')).toBe(true)
    expect(asked).toEqual(['www.shop.evil.com', 'shop.evil.com', 'evil.com'])
    expect(await isBlockedSite(db({ data: [] }), 'a.com')).toBe(false)
    expect(await isBlockedSite(db({ error: { code: 'PGRST205' } }), 'a.com')).toBe(false)
    await expect(isBlockedSite(db({ error: { message: 'down' } }), 'a.com')).rejects.toThrow()
  })
})
