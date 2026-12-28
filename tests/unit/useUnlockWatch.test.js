// @vitest-environment jsdom
// A locked article asks "is this unlocked yet?" quickly while a payment is
// expected, briefly after the reader comes back to the tab, and otherwise never.
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const watched = vi.hoisted(() => new Set())
vi.mock('@/lib/ecash/watchPaymentAddress', () => ({
  watchPaymentAddress: vi.fn((address, onTx) => {
    const entry = { address, onTx }
    watched.add(entry)
    return () => watched.delete(entry)
  }),
}))

import { useUnlockWatch } from '@/lib/ecash/useUnlockWatch'

const MINUTE = 60 * 1000
let visibility
let check

const wait = (ms) => act(() => vi.advanceTimersByTimeAsync(ms))
const setTab = (state) =>
  act(async () => {
    visibility = state
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(0)
  })
const leaveAndReturn = async () => {
  await setTab('hidden')
  await setTab('visible')
}
const open = (props = {}) =>
  renderHook((p) => useUnlockWatch({ locked: true, paying: false, check, address: 'ecash:qwriter', ...p }), {
    initialProps: props,
  })
/** Checks made while `ms` passes. */
const during = async (ms) => {
  const before = check.mock.calls.length
  await wait(ms)
  return check.mock.calls.length - before
}

beforeEach(() => {
  vi.useFakeTimers()
  watched.clear()
  visibility = 'visible'
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
  check = vi.fn(async () => false)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('useUnlockWatch', () => {
  it('never asks while the article is just open', async () => {
    open()
    expect(await during(60 * MINUTE)).toBe(0)
    expect(watched.size).toBe(0)
  })

  it('asks a few times after the reader comes back, then stops', async () => {
    open()
    await leaveAndReturn()
    expect(check).toHaveBeenCalledTimes(1)
    await wait(MINUTE)
    expect(check).toHaveBeenCalledTimes(4)
    expect(await during(60 * MINUTE)).toBe(0)

    await leaveAndReturn()
    await wait(MINUTE)
    expect(check).toHaveBeenCalledTimes(8)
  })

  it('does not ask when the tab is only hidden', async () => {
    open()
    await setTab('hidden')
    expect(await during(MINUTE)).toBe(0)
  })

  it('asks quickly while a payment is expected, then eases off, then stops', async () => {
    open({ paying: true })
    await wait(0)
    expect(check).toHaveBeenCalledTimes(1)
    expect(await during(12 * 1000)).toBe(10)
    await wait(4 * MINUTE)
    const perMinute = await during(MINUTE)
    expect(perMinute).toBe(6)
    await wait(30 * MINUTE)
    expect(await during(60 * MINUTE)).toBe(0)
    expect(watched.size).toBe(0)
  })

  it('is quick again when the reader returns from their wallet', async () => {
    open({ paying: true })
    await wait(40 * MINUTE)
    await setTab('hidden')
    const before = check.mock.calls.length
    await setTab('visible')
    expect(check.mock.calls.length).toBe(before + 1)
    expect(await during(12 * 1000)).toBe(10)
  })

  it('starts asking at once when the reader presses Unlock', async () => {
    const { rerender } = open()
    await wait(MINUTE)
    expect(check).not.toHaveBeenCalled()
    rerender({ paying: true })
    await wait(0)
    expect(check).toHaveBeenCalledTimes(1)
  })

  it('checks the moment a payment reaches the writer, in the slow stretch too', async () => {
    open({ paying: true })
    await wait(10 * MINUTE)
    expect([...watched].map((w) => w.address)).toEqual(['ecash:qwriter'])
    const before = check.mock.calls.length
    await act(async () => [...watched][0].onTx('txid'))
    expect(check.mock.calls.length).toBe(before + 1)
  })

  it('stops for good once unlocked, or when the page closes', async () => {
    check.mockResolvedValueOnce(false).mockResolvedValue(true)
    const first = open({ paying: true })
    await wait(5000)
    expect(check).toHaveBeenCalledTimes(2)
    first.rerender({ locked: false })
    await leaveAndReturn()
    await wait(MINUTE)
    expect(check).toHaveBeenCalledTimes(2)
    first.unmount()

    check = vi.fn(async () => false)
    const second = open({ paying: true })
    await wait(4 * MINUTE)
    second.unmount()
    expect(await during(10 * MINUTE)).toBe(0)
    expect(watched.size).toBe(0)
  })
})
