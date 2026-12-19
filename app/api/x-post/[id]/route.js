export const runtime = 'nodejs'
import { NextResponse } from 'next/server'
import { fetchTweet } from 'react-tweet/api'
import { prepareXPostForEmbed, xPostFromOembed, xOembedUrl } from '@/lib/xPostData'
import { getClientIp, rateLimit } from '@/lib/rateLimit'

// GET /api/x-post/<id> — one X post's public data, shaped for an embed card
// (components/feed/XEmbed). Fetched server-side from X's syndication endpoint
// (the one X's own embeds use; no API key) so a reader's browser never talks to
// X for the data, and filtered by prepareXPostForEmbed (markup neutralized,
// sensitive media withheld) before it leaves the server.
//
// If X refuses the syndication request (since 2026-12-19 it answers servers
// with 403 for every post), the post comes from X's official oEmbed endpoint
// instead: text, author and date only, drawn as a text card (pow_lite).
//
// Response shape is what react-tweet's useTweet expects: { data } on 200; a
// non-2xx makes the card fall back to a plain "view on X" link.
//
// Cached at the CDN (s-maxage) AND in Next's data cache (revalidate), so a post
// embedded in a busy feed costs one upstream fetch an hour, not one per reader.

const ID_RE = /^\d{1,20}$/
const OK_CACHE = 'public, s-maxage=3600, stale-while-revalidate=86400'
const GONE_CACHE = 'public, s-maxage=600, stale-while-revalidate=3600'
const FAIL_CACHE = 'public, s-maxage=60'

export async function GET(req, { params }) {
  const { id } = await params
  if (!ID_RE.test(String(id ?? ''))) {
    return NextResponse.json({ error: 'Invalid post id' }, { status: 400 })
  }

  // Only CDN misses reach here; this just stops a loop of random ids from
  // turning us into a free X scraper (and getting our egress rate-limited).
  if (!(await rateLimit(getClientIp(req), 120, 60, 'x-post'))) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }

  const gone = () =>
    NextResponse.json({ error: 'Post unavailable' }, { status: 404, headers: { 'Cache-Control': GONE_CACHE } })
  const ok = (data) => NextResponse.json({ data }, { headers: { 'Cache-Control': OK_CACHE } })

  // 1. The rich post (text + images/video + quoted post), when X serves it.
  let syndication = null
  try {
    // fetchTweet, not getTweet: same request, minus getTweet's console.error on
    // every deleted/protected post (routine here, not a bug to log).
    syndication = await fetchTweet(id, { next: { revalidate: 3600 } })
  } catch {
    /* X refused or failed: try oEmbed below */
  }
  if (syndication) {
    const data = prepareXPostForEmbed(syndication.data)
    // Deleted, protected, suspended, or never existed.
    return data ? ok(data) : gone()
  }

  // 2. X's official oEmbed: text, author and date only.
  try {
    const res = await fetch(xOembedUrl(id), {
      next: { revalidate: 3600 },
      signal: AbortSignal.timeout(8000),
    })
    if (res.status === 404) return gone()
    if (!res.ok) throw new Error(`oEmbed ${res.status}`)
    const data = xPostFromOembed(await res.json(), id)
    if (!data) throw new Error('oEmbed: unusable answer')
    return ok(data)
  } catch {
    return NextResponse.json(
      { error: 'Could not load post' },
      { status: 502, headers: { 'Cache-Control': FAIL_CACHE } },
    )
  }
}
