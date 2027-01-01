import LineIcon from '@/components/LineIcon'

const fmt = (n) =>
  new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n)

/** The views icon and "1.2K", or nothing for null. `words` writes it out
 *  ("1.2K views") and puts `before` in front of it. */
export default function ViewCount({ count: n = null, className = 'viewcount', words = false, before = null }) {
  if (n == null) return null
  const label = `${n.toLocaleString('en-US')} ${n === 1 ? 'view' : 'views'}`
  if (words) {
    return (
      <>
        {before}
        <span title={label}>{fmt(n)} {n === 1 ? 'view' : 'views'}</span>
      </>
    )
  }
  return (
    <span className={className} title={label}>
      <LineIcon name="views" /> <span aria-label={label}>{fmt(n)}</span>
    </span>
  )
}
