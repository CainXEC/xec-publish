'use client'
// =============================================================================
//  PresenceHeartbeat.js — the "who's here" beacon, mounted once site-wide.
//
//  It counts people, not tabs. While the page is on screen it pings
//  /api/presence every ~150s with a random id that every tab in this browser
//  shares, and again when the reader comes back to it. A tab in the background
//  sends nothing, so a forgotten one drops out of the count by itself; a quick
//  trip to Cashtab doesn't, because the server remembers a ping for 6 minutes.
//  Automated browsers never ping.
//
//  It renders NOTHING and never blocks: the first ping fires after paint, and
//  each request is fire-and-forget. The count that comes back is broadcast on a
//  `pow:presence` window event so any listener (the top bar's live pill, the
//  activity rail) can show it — this tab's own heartbeat doubles as their data
//  source, so they need no request of their own.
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
// 500k/month cap that presence has blown twice, so only pages showing the count
// keep asking for it; a phone doesn't, outside the Live tab. That's what pays for
// refreshing the pill every 5 minutes instead of 15. The count itself is also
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
const STORE_KEY = 'pow_visitor'
const ID_MAX_AGE_MS = 24 * 60 * 60 * 1000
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

// The id this page last used, as { id, at }. It stands in when the browser blocks
// storage: that reader still counts, as one person per page load.
let visitor = null

function isFresh(v) {
  const age = Date.now() - v?.at
  // False when there's no id yet, and when it's dated in the future (clock changed).
  return age >= 0 && age <= ID_MAX_AGE_MS
}

// One random id per browser, shared by all its tabs through localStorage. Read
// again on every ping so the tabs stay in step when one of them replaces it, and
// replaced after a day so it can't be used to follow anyone over time.
function visitorId() {
  let saved = null
  try {
    saved = JSON.parse(window.localStorage.getItem(STORE_KEY))
  } catch {
    /* storage blocked, or not something we wrote */
  }
  if (isFresh(saved)) {
    visitor = saved
  } else if (!isFresh(visitor)) {
    const raw =
      (typeof crypto !== 'undefined' && crypto.randomUUID?.()) ||
      `${Date.now()}-${Math.random().toString(36).slice(2)}`
    visitor = { id: raw.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64), at: Date.now() }
    try {
      window.localStorage.setItem(STORE_KEY, JSON.stringify(visitor))
    } catch {
      /* storage blocked or full */
    }
  }
  return visitor.id
}

export default function PresenceHeartbeat() {
  useEffect(() => {
    if (navigator.webdriver === true) return
    let stopped = false
    let lastPingAt = 0
    let lastCountAt = 0

    // `wantCount` asks the server to compute + return the live count. We only
    // want it on the first beat and then ~every COUNT_EVERY_MS while it's on
    // screen; the beats in between are cheap presence refreshes and keep the
    // last number on screen.
    const ping = async (wantCount = false) => {
      // Only a page someone can see counts. Checked before lastPingAt is set, so
      // a page opened in the background still pings the moment it's first shown.
      if (document.visibilityState !== 'visible') return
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
          body: JSON.stringify({ id: visitorId(), count: includeCount }),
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
