import Link from 'next/link'
import { MARKETPLACE_OFF_MESSAGE } from '@/lib/marketplaceSwitch'

// Stands in for /marketplace and /claim-handle — see lib/marketplaceSwitch.js.
export default function MarketplacePaused() {
  return (
    <main style={{ maxWidth: 480, margin: '0 auto', padding: '96px 24px', textAlign: 'center', lineHeight: 1.6 }}>
      <h1 style={{ fontSize: 24, fontWeight: 700, marginBottom: 16 }}>Marketplace paused</h1>
      <p style={{ marginBottom: 12 }}>{MARKETPLACE_OFF_MESSAGE}</p>
      <p style={{ marginBottom: 24 }}>Handles you already own are unaffected.</p>
      <Link href="/" style={{ textDecoration: 'underline' }}>Back to the feed</Link>
    </main>
  )
}
