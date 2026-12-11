'use client'
// =============================================================================
//  PresenceHeartbeat.js — the "who's here" beacon, mounted once site-wide.
//
//  Every open tab pings /api/presence on a ~150s heartbeat with a stable
//  per-tab id, and re-pings whenever the tab is refocused so a returning
//  reader is counted promptly. It renders NOTHING and never blocks: the first
//  ping fires after paint, and each request is fire-and-forget. The count that
//  comes back is broadcast on a `pow:presence` window event so any listener
//  (the top bar's live pill, the activity rail) can show it — this tab's own
//  heartbeat doubles as their data source, so they need no request of their own.
//
//  Runs everywhere (mobile included) so the count reflects the whole site,
//  even though mostly desktop displays it.
// =============================================================================

import { useEffect } from 'react'
import { DESKTOP_MIN } from '@/lib/liveRail'

const PING_MS = 150_000
// How often a tab that is SHOWING the count re-reads it (every other beat; the
// 10s of slack keeps timer drift from slipping it to the third). The beats in
// between just refresh presence (a single cheap zadd).
//
// Reading the count is the expensive part and Redis is on a free plan with a hard
// 500k/month cap that presence has blown twice, so only tabs that need it ask:
// background tabs and phones never do after their first beat. That's what pays
// for refreshing the pill every 5 minutes instead of 15. The count itself is also
// server-cached, so the prune+ZCARD doesn't scale with concurrent readers.
const COUNT_EVERY_MS = 290_000

// Is the count on screen right now? Desktop always shows it (the top bar's pill);
// on a phone only the Live tab does.
function countIsVisible() {
  if (document.visibilityState !== 'visible') return false
  return (
    window.matchMedia(`(min-width: ${DESKTOP_MIN}px)`).matches ||
    window.location.pathname === '/live'
  )
}
const STORE_KEY = 'pow_tab_id'
const PRESENCE_EVENT = 'pow:presence'
// A freshly-mounted listener (the activity rail after an in-app navigation)
// fires this to ask for the current number instead of waiting for the next beat.
const PRESENCE_REQUEST = 'pow:presence-request'

// Broadcast a count AND remember it on `window`, so a listener that mounts
// between beats can read the last-known value synchronously (see ActivityRail).
function publishCount(n) {
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return
  try {
    window.__powPresenceCount = n
  } catch {
    /* non-fatal */
  }
  window.dispatchEvent(new CustomEvent(PRESENCE_EVENT, { detail: n }))
}

// One id per browser tab. sessionStorage is per-tab, so two tabs = two ids =
// two counted sessions (the ordinary meaning of "online now").
function tabId() {
  try {
    let id = sessionStorage.getItem(STORE_KEY)
    if (!id) {
      const raw =
        (typeof crypto !== 'undefined' && crypto.randomUUID?.()) ||
        `${Date.now()}-${Math.random().toString(36).slice(2)}`
      id = raw.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64)
      sessionStorage.setItem(STORE_KEY, id)
    }
    return id
  } catch {
    return null
  }
}

export default function PresenceHeartbeat() {
  useEffect(() => {
    const id = tabId()
    if (!id) return
    let stopped = false
    let lastPingAt = 0
    let lastCountAt = 0

    // `wantCount` asks the server to compute + return the live count. We only
    // want it on the first beat and then ~every COUNT_EVERY_MS while it's on
    // screen; the beats in between are cheap presence refreshes and keep the
    // last number on screen.
    const ping = async (wantCount = false) => {
      lastPingAt = Date.now()
      const includeCount =
        wantCount ||
        lastCountAt === 0 ||
        (lastPingAt - lastCountAt >= COUNT_EVERY_MS && countIsVisible())
      if (includeCount) lastCountAt = lastPingAt
      try {
        const res = await fetch('/api/presence', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id, count: includeCount }),
          cache: 'no-store',
          keepalive: true,
        })
        const data = await res.json()
        // A refresh-only beat returns no count; keep whatever we last showed.
        if (!stopped && typeof data?.count === 'number') publishCount(data.count)
      } catch {
        /* best-effort; the next beat covers it */
      }
    }

    void ping(true)
    const iv = setInterval(() => void ping(), PING_MS)
    // A returning reader should be counted (and see a fresh number) promptly.
    const onVis = () => {
      if (document.visibilityState !== 'visible') return
      // Rapid focus toggling (alt-tabbing between windows) shouldn't fire a
      // POST per switch — the beat and onRequest already cover the gap.
      if (Date.now() - lastPingAt < 30_000) return
      void ping(true)
    }
    document.addEventListener('visibilitychange', onVis)

    // Answer a rail that just mounted: re-broadcast the cached count at once so
    // it paints instantly, then refresh from the server — unless we just pinged
    // (dedupes the double-mount on hard load and rapid in-app nav bursts).
    const onRequest = () => {
      if (typeof window.__powPresenceCount === 'number') {
        window.dispatchEvent(
          new CustomEvent(PRESENCE_EVENT, { detail: window.__powPresenceCount }),
        )
      }
      // No cached number yet (a fresh load with the rail already on screen) →
      // fetch one now; otherwise let the normal cadence handle the refresh.
      if (typeof window.__powPresenceCount !== 'number' && Date.now() - lastPingAt > 5_000) {
        void ping(true)
      }
    }
    window.addEventListener(PRESENCE_REQUEST, onRequest)

    return () => {
      stopped = true
      clearInterval(iv)
      document.removeEventListener('visibilitychange', onVis)
      window.removeEventListener(PRESENCE_REQUEST, onRequest)
    }
  }, [])

  return null
}
