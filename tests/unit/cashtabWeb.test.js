// @vitest-environment jsdom
// Code that moves this tab: with the Cashtab web wallet switched on it opens
// cashtab.com normally; switched off it must show the warning instead. Every
// other link is left alone either way.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CASHTAB_WEB_BLOCKED_EVENT, CASHTAB_WEB_OFF, openInThisTab } from '@/lib/ecash/cashtabWeb'

const warned = []
const onBlocked = (e) => warned.push(e.detail.url)
window.addEventListener(CASHTAB_WEB_BLOCKED_EVENT, onBlocked)
afterEach(() => { warned.length = 0 })

describe('openInThisTab', () => {
  it.runIf(CASHTAB_WEB_OFF)('warns instead of opening cashtab.com', () => {
    const go = vi.fn()
    for (const url of ['https://cashtab.com/#/token/abc', 'https://www.cashtab.com/', 'https://CASHTAB.com']) {
      openInThisTab(url, go)
    }
    expect(go).not.toHaveBeenCalled()
    expect(warned).toHaveLength(3)
  })

  it.runIf(!CASHTAB_WEB_OFF)('opens cashtab.com with no warning', () => {
    const go = vi.fn()
    openInThisTab('https://cashtab.com/#/token/abc', go)
    expect(go).toHaveBeenCalledWith('https://cashtab.com/#/token/abc')
    expect(warned).toEqual([])
  })

  it('opens anything else', () => {
    const go = vi.fn()
    openInThisTab('https://explorer.e.cash/tx/abc', go)
    openInThisTab('/@cain', go)
    expect(go.mock.calls.map((c) => c[0])).toEqual(['https://explorer.e.cash/tx/abc', '/@cain'])
    expect(warned).toEqual([])
  })
})
