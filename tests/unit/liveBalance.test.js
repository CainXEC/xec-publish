// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

// The network, as the balance code sees it: what each address holds, and whether
// reads work at all.
const net = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_POCKET_ENABLED = 'true'
  return { online: true, reads: 0, sats: {}, wake: new Set() }
})
vi.mock('chronik-client', () => ({
  ChronikClient: class {
    address = (address) => ({
      utxos: async () => {
        net.reads += 1
        if (!net.online) throw new Error('Failed to fetch')
        return { utxos: [{ sats: BigInt(net.sats[address]) }, { sats: 546n, token: {} }] }
      },
    })
  },
}))
vi.mock('@/lib/ecash/watchPaymentAddress', () => ({
  watchPaymentAddress: (_address, _onTx, onWake) => {
    net.wake.add(onWake)
    return () => net.wake.delete(onWake)
  },
}))
vi.mock('@/lib/pocket/storage', () => ({
  loadPocket: () => ({ address: 'ecash:pocket' }),
  onPocketStorageChange: () => {},
}))

import { getXecBalanceSats } from '@/lib/xecBalance'
import { useSelfBalanceSats } from '@/lib/useSelfBalanceSats'
import { usePocket } from '@/lib/pocket/store'

const wakeUp = () => act(async () => net.wake.forEach((cb) => cb()))

beforeEach(() => {
  Object.assign(net, { online: true, reads: 0, sats: { 'ecash:main': 70000, 'ecash:pocket': 30000 } })
  vi.stubGlobal('fetch', async () => ({
    json: async () => ({ authenticated: true, accountId: 'a1', address: 'ecash:main' }),
  }))
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('tells "could not read" apart from an empty wallet', async () => {
  net.sats['ecash:main'] = 0
  expect(await getXecBalanceSats('ecash:main')).toBe(0)
  net.online = false
  expect(await getXecBalanceSats('ecash:main')).toBeNull()
  expect(net.reads).toBe(2)
})

it('a tab waking up offline keeps its balance, then picks up the new one', async () => {
  const { result } = renderHook(() => ({ total: useSelfBalanceSats().totalSats, pocket: usePocket().balanceSats }))
  await waitFor(() => expect(result.current).toEqual({ total: 100000, pocket: 30000 }))

  vi.useFakeTimers()
  const seen = []
  net.online = false
  await wakeUp()
  seen.push(result.current.total, result.current.pocket)

  // Wi-Fi returns, and something was received meanwhile: the retry finds it.
  net.online = true
  net.sats['ecash:main'] = 80000
  await act(() => vi.advanceTimersByTimeAsync(2000))
  seen.push(result.current.total, result.current.pocket)
  expect(seen).toEqual([100000, 30000, 110000, 30000])
})
