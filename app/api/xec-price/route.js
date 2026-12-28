export const runtime = 'nodejs'
import { NextResponse } from 'next/server'

// Current XEC price in USD, from CoinGecko. Fetched server-side (no browser CORS)
// and cached so readers don't hammer the upstream: it's shown as a rough figure
// beside article prices, so five minutes old is plenty fresh. Degrades quietly: on
// any failure returns { ok:false } (never cached) and the UI omits the $ value.
const FRESH_SECONDS = 300
export async function GET() {
  try {
    const res = await fetch(
      'https://api.coingecko.com/api/v3/simple/price?ids=ecash&vs_currencies=usd',
      { next: { revalidate: FRESH_SECONDS }, headers: { accept: 'application/json' } },
    )
    if (!res.ok) {
      return NextResponse.json({ ok: false }, { status: 200 })
    }
    const data = await res.json()
    const usd = Number(data?.ecash?.usd)
    if (!Number.isFinite(usd) || usd <= 0) {
      return NextResponse.json({ ok: false }, { status: 200 })
    }
    return NextResponse.json(
      { ok: true, usd },
      {
        headers: {
          'Cache-Control': `public, s-maxage=${FRESH_SECONDS}, stale-while-revalidate=3600`,
        },
      },
    )
  } catch {
    return NextResponse.json({ ok: false }, { status: 200 })
  }
}
