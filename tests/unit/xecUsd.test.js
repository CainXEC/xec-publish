import { afterEach, describe, expect, it, vi } from 'vitest'
import { roughUsd } from '@/lib/xecUsd'

const RATE = 0.00000453

describe('an XEC price in everyday money', () => {
  it.each([
    [100, 'less than 1¢'],
    [1000, 'less than 1¢'],
    [10_000, 'about 5¢'],
    [100_000, 'about 45¢'],
    [219_600, 'about 99¢'],
    [220_000, 'about $1.00'],
    [1_000_000, 'about $4.53'],
    [500_000_000, 'about $2,265.00'],
  ])('%i XEC is %s', (xec, label) => {
    expect(roughUsd(xec, RATE)).toBe(label)
  })

  it.each([
    ['no rate yet', 100, null],
    ['a free article', 0, RATE],
    ['no price at all', null, RATE],
    ['a nonsense price', 'abc', RATE],
  ])('says nothing for %s', (_, xec, rate) => {
    expect(roughUsd(xec, rate)).toBeNull()
  })
})

describe('looking the rate up', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })
  const answer = (body) => ({ ok: true, json: async () => body })

  it('asks once however many prices are on the page', async () => {
    const fetchMock = vi.fn(async () => answer({ ok: true, usd: RATE }))
    vi.stubGlobal('fetch', fetchMock)
    const { fetchUsdPerXec } = await import('@/lib/xecUsd')
    expect(await Promise.all([fetchUsdPerXec(), fetchUsdPerXec()])).toEqual([RATE, RATE])
    expect(await fetchUsdPerXec()).toBe(RATE)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('gives null on a failure, and tries again next time', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(answer({ ok: false }))
      .mockResolvedValueOnce(answer({ ok: true, usd: RATE }))
    vi.stubGlobal('fetch', fetchMock)
    const { fetchUsdPerXec } = await import('@/lib/xecUsd')
    expect(await fetchUsdPerXec()).toBeNull()
    expect(await fetchUsdPerXec()).toBeNull()
    expect(await fetchUsdPerXec()).toBe(RATE)
  })
})
