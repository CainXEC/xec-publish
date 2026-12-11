'use client'
// =============================================================================
//  LivePill.js — the top bar's "● 4 online" button (desktop only, CSS-hidden
//  below 1100px where the bottom bar's Live tab does the job).
//
//  On pages that carry the live rail (home, thread, forum, article) it opens and
//  closes that rail. Everywhere else it's a link to the full-page /live.
//
//  When the count is unavailable it reads "Live", so the control never vanishes.
// =============================================================================

import Link from 'next/link'
import { usePresenceCount } from '@/lib/usePresenceCount'
import { useLiveRailOpen } from '@/lib/useLiveRailOpen'
import { setLiveRailOpen } from '@/lib/liveRail'

export default function LivePill({ togglesRail = false }) {
  const online = usePresenceCount()
  const open = useLiveRailOpen()

  const label = online != null ? `${online.toLocaleString()} online` : 'Live'
  const body = (
    <>
      <span className="livepill-dot" aria-hidden />
      {label}
    </>
  )

  if (!togglesRail) {
    return (
      <Link href="/live" className="livepill" title="See live activity">
        {body}
      </Link>
    )
  }

  const action = open ? 'Hide live activity' : 'Show live activity'
  return (
    <button
      type="button"
      className={`livepill${open ? ' on' : ''}`}
      onClick={() => setLiveRailOpen(!open)}
      aria-expanded={open}
      aria-controls="live-rail"
      aria-label={`${label}. ${action}`}
      title={action}
    >
      {body}
      <svg
        className="livepill-ico"
        width="15"
        height="15"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
        aria-hidden
      >
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <path d="M15 4v16" />
        {open ? <rect x="15" y="4" width="6" height="16" fill="currentColor" stroke="none" /> : null}
      </svg>
    </button>
  )
}
