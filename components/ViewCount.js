'use client'

import { useViewCount } from '@/lib/viewTracker'

const fmt = (n) =>
  new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n)

/** "👁 1.2K", or nothing when there is no count this viewer may see. `words`
 *  writes it out ("1.2K views") and puts `before` in front of it. */
export default function ViewCount({ kind, id, count = null, isOwn = false, className = 'viewcount', words = false, before = null }) {
  const n = useViewCount(kind, id, count, isOwn)
  if (!n) return null
  const label = `${n.toLocaleString('en-US')} ${n === 1 ? 'view' : 'views'}`
  const title = isOwn && count == null ? `${label} (only you can see this)` : label
  if (words) {
    return (
      <>
        {before}
        <span title={title}>{fmt(n)} {n === 1 ? 'view' : 'views'}</span>
      </>
    )
  }
  return (
    <span className={className} title={title}>
      <span aria-hidden>👁</span> <span aria-label={label}>{fmt(n)}</span>
    </span>
  )
}
