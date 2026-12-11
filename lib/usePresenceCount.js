'use client'

import { useEffect, useState } from 'react'

/** How many people are on the site right now, as broadcast by the site-wide
 *  PresenceHeartbeat — listening costs no request. Null until a number is known
 *  (and it stays null if the presence store is unavailable). */
export function usePresenceCount() {
  const [online, setOnline] = useState(null)

  useEffect(() => {
    const onPresence = (e) => {
      const n = e.detail
      if (typeof n === 'number' && Number.isFinite(n) && n >= 0) setOnline(n)
    }
    window.addEventListener('pow:presence', onPresence)
    // Ask the heartbeat for the number it already has (it survives in-app
    // navigation on window), so a freshly-mounted listener paints it at once
    // instead of waiting for the next beat. The answer comes back as an event.
    window.dispatchEvent(new Event('pow:presence-request'))
    return () => window.removeEventListener('pow:presence', onPresence)
  }, [])

  return online
}
