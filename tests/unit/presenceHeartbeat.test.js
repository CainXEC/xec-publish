// @vitest-environment jsdom
// The "online" count is people, not tabs: one id per browser, and only while the
// site is on screen.
import { act, cleanup, render } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE

let visibility

/** Load the site in a new tab: fresh code and sessionStorage, same localStorage. */
async function openTab() {
  window.sessionStorage.clear()
  delete window.__powPresenceCount
  vi.resetModules()
  const { default: PresenceHeartbeat } = await import('@/components/PresenceHeartbeat')
  const tab = render(createElement(PresenceHeartbeat))
  await act(() => vi.advanceTimersByTimeAsync(0))
  return tab
}
const wait = (ms) => act(() => vi.advanceTimersByTimeAsync(ms))
const setTab = (state) =>
  act(async () => {
    visibility = state
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(0)
  })
const pings = () => fetch.mock.calls.map(([, init]) => JSON.parse(init.body))
const ids = () => pings().map((p) => p.id)
const blockStorage = (...methods) => {
  for (const method of methods) {
    vi.spyOn(Storage.prototype, method).mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  window.localStorage.clear()
  visibility = 'visible'
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
  window.matchMedia = vi.fn(() => ({ matches: true }))
  vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => ({ ok: true, count: 1 }) })))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  delete navigator.webdriver
  delete window.matchMedia
})

it('sends the same id from two tabs in one browser', async () => {
  await openTab()
  await openTab()
  expect(ids()).toHaveLength(2)
  expect(ids()[0]).toMatch(/^[A-Za-z0-9_-]{8,64}$/)
  expect(ids()[1]).toBe(ids()[0])
})

it('sends nothing from a hidden tab, then pings as soon as it is shown', async () => {
  visibility = 'hidden'
  await openTab()
  await act(async () => window.dispatchEvent(new Event('pow:presence-request')))
  await wait(10 * MINUTE)
  await act(async () => window.dispatchEvent(new Event('pow:presence-request')))
  expect(fetch).not.toHaveBeenCalled()

  await setTab('visible')
  expect(pings()).toEqual([{ id: expect.any(String), count: true }])
})

it('pings a tab opened in the background even when it is shown within seconds', async () => {
  visibility = 'hidden'
  await openTab()
  await wait(2 * SECOND)
  await setTab('visible')
  expect(fetch).toHaveBeenCalledTimes(1)
})

it('stops when the tab is hidden, and does not ping on every quick switch back', async () => {
  await openTab()
  await wait(10 * SECOND)
  await setTab('hidden')
  await setTab('visible')
  expect(fetch).toHaveBeenCalledTimes(1)

  await setTab('hidden')
  await wait(HOUR)
  expect(fetch).toHaveBeenCalledTimes(1)
  await setTab('visible')
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('keeps the 150s beat, asking for the count on every other one', async () => {
  await openTab()
  await wait(10 * MINUTE)
  expect(pings().map((p) => p.count)).toEqual([true, false, true, false, true])
})

it('replaces an id more than 24 hours old, in every tab', async () => {
  await openTab()
  await openTab()
  const [first] = ids()
  await wait(23 * HOUR)
  expect(new Set(ids())).toEqual(new Set([first]))

  await wait(2 * HOUR)
  const [a, b] = ids().slice(-2)
  expect(a).not.toBe(first)
  expect(b).toBe(a)
})

it('still pings, with one id, when localStorage is blocked', async () => {
  blockStorage('getItem', 'setItem')
  await openTab()
  await wait(5 * MINUTE)
  expect(ids()).toHaveLength(3)
  expect(ids()[0]).toMatch(/^[A-Za-z0-9_-]{8,64}$/)
  expect(new Set(ids()).size).toBe(1)
})

it('keeps one id when an expired one cannot be overwritten', async () => {
  window.localStorage.setItem('pow_visitor', JSON.stringify({ id: 'expired-id', at: Date.now() - 25 * HOUR }))
  blockStorage('setItem')
  await openTab()
  await wait(5 * MINUTE)
  expect(ids()).toHaveLength(3)
  expect(ids()).not.toContain('expired-id')
  expect(new Set(ids()).size).toBe(1)
})

it('sends nothing from an automated browser', async () => {
  Object.defineProperty(navigator, 'webdriver', { value: true, configurable: true })
  await openTab()
  await wait(10 * MINUTE)
  await setTab('hidden')
  await setTab('visible')
  expect(fetch).not.toHaveBeenCalled()
})
