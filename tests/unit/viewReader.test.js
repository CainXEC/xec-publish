import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isBotAgent, readerCode } from '@/lib/viewReader'

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1'
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36'
const now = new Date('2026-12-31T12:00:00Z')
const code = (o) => readerCode({ ip: '203.0.113.9', userAgent: IPHONE, now, ...o })

describe('readerCode', () => {
  beforeEach(() => vi.stubEnv('COOKIE_SECRET', 'test-secret'))
  afterEach(() => vi.unstubAllEnvs())

  it('is the same reader all day and a new code the next day', () => {
    expect(code({ now: new Date('2026-12-31T23:59:00Z') })).toBe(code())
    expect(code({ now: new Date('2027-01-01T00:01:00Z') })).not.toBe(code())
  })
  it('never contains the address, and depends on the secret', () => {
    const before = code()
    expect(before).not.toContain('203')
    vi.stubEnv('COOKIE_SECRET', 'another')
    expect(code()).not.toBe(before)
  })
  it('tells devices apart, but not invented browser versions', () => {
    expect(code({ userAgent: MAC })).not.toBe(code())
    expect(code({ userAgent: MAC.replace('143', '999') })).toBe(code({ userAgent: MAC }))
  })
  it('follows a signed-in account across devices', () => {
    expect(code({ accountId: 'a' })).toBe(code({ accountId: 'a', ip: '198.51.100.1', userAgent: MAC }))
  })
  it('treats one IPv6 network as one reader, however it is written', () => {
    const a = code({ ip: '2001:db8:1:2:aaaa:bbbb:cccc:dddd' })
    expect(code({ ip: '2001:0db8:0001:0002::1' })).toBe(a)
    expect(code({ ip: '2001:db8:1:3::1' })).not.toBe(a)
    expect(code({ ip: '::ffff:203.0.113.9' })).toBe(code())
  })
})

it('spots bots, not people', () => {
  for (const ua of ['', 'Googlebot/2.1', 'curl/8.0', 'HeadlessChrome/143', 'python-requests/2']) expect(isBotAgent(ua)).toBe(true)
  for (const ua of [IPHONE, MAC]) expect(isBotAgent(ua)).toBe(false)
})
