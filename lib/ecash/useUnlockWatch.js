import { useEffect, useState } from 'react'
import { pollUntil } from '@/lib/ecash/pollUntil'

// =============================================================================
//  useUnlockWatch — how often a locked article asks "is this unlocked yet?"
//
//  Only as often as an answer could be new:
//    - a payment is expected → every 1.2 s for 3 minutes, then every 10 s until
//      half an hour is up. A payment seen on chain still triggers a check at once.
//    - the reader came back to this tab → a few checks over 15 s, in case they
//      paid somewhere else, then nothing.
//    - the article is just open → nothing.
//  Coming back to the tab always starts over, so someone returning from their
//  wallet gets the fast checks again however long they were away.
// =============================================================================

export const PAYING_FAST_MS = 1200
export const PAYING_FAST_FOR_MS = 3 * 60 * 1000
export const PAYING_SLOW_MS = 10 * 1000
export const PAYING_SLOW_FOR_MS = 27 * 60 * 1000
export const RETURNED_EVERY_MS = 5 * 1000
export const RETURNED_FOR_MS = 16 * 1000

function watchPaying(check, address) {
  let stopSlow = null
  const stopFast = pollUntil(check, {
    intervalMs: PAYING_FAST_MS,
    maxLifetimeMs: PAYING_FAST_FOR_MS,
    onWsAddress: address,
    onLifetimeExpired: () => {
      stopSlow = pollUntil(check, {
        intervalMs: PAYING_SLOW_MS,
        maxLifetimeMs: PAYING_SLOW_FOR_MS,
        onWsAddress: address,
        immediate: false,
      })
    },
  })
  return () => {
    stopFast()
    stopSlow?.()
  }
}

/**
 * @param {object} opts
 * @param {boolean} opts.locked   false once there is nothing left to wait for
 * @param {boolean} opts.paying   a payment for this article is expected
 * @param {() => Promise<boolean>} opts.check  resolves true once unlocked (keep it memoized)
 * @param {string} [opts.address] the writer's address, watched while paying
 */
export function useUnlockWatch({ locked, paying, check, address = '' }) {
  // Times the reader has come back to this tab.
  const [returns, setReturns] = useState(0)

  useEffect(() => {
    if (!locked) return
    const onVisible = () => {
      if (document.visibilityState === 'visible') setReturns((n) => n + 1)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [locked])

  useEffect(() => {
    if (!locked) return
    const run = async () => ({ done: await check() })
    if (paying) return watchPaying(run, address)
    if (returns > 0) {
      return pollUntil(run, { intervalMs: RETURNED_EVERY_MS, maxLifetimeMs: RETURNED_FOR_MS })
    }
  }, [locked, paying, returns, check, address])
}
