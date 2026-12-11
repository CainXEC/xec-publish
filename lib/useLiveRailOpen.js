'use client'

import { useSyncExternalStore } from 'react'
import { isLiveRailOpen, subscribeLiveRail } from '@/lib/liveRail'

/** Live view of the rail's open/closed state (see lib/liveRail.js). Closed on
 *  the server and during hydration; CSS already has the real layout by then. */
export function useLiveRailOpen() {
  return useSyncExternalStore(subscribeLiveRail, isLiveRailOpen, () => false)
}
