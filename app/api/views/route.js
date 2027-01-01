// =============================================================================
//  app/api/views/route.js
//
//  POST { posts: [txid], articles: [id] } — the browser reporting what its reader
//       looked at (lib/viewTracker.js). Always 204: it's a beacon, nobody reads
//       the answer.
//  GET  ?posts=a,b&articles=c — an author's counts on their OWN work, including
//       the ones too low to show anyone else.
//
//  No Redis here: one report per batch would eat the monthly request cap.
//  Repeats are caught in the database instead (sql/view_counts.sql).
// =============================================================================

import { NextResponse } from 'next/server'
import { adminDb } from '@/lib/db'
import { getClientIp } from '@/lib/rateLimit'
import { getSession } from '@/lib/session'
import { isBotAgent, readerCode } from '@/lib/viewReader'
import { cleanArticleIds, cleanPostIds, ownViewCounts } from '@/lib/viewCounts'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const done = () => new NextResponse(null, { status: 204 })

export async function POST(req) {
  const userAgent = req.headers.get('user-agent') ?? ''
  if (isBotAgent(userAgent)) return done()
  // Another site's page can't report views through its visitors.
  const from = req.headers.get('sec-fetch-site')
  if (from && from !== 'same-origin') return done()

  const body = await req.json().catch(() => null)
  const posts = cleanPostIds(body?.posts)
  const articles = cleanArticleIds(body?.articles)
  if (!posts.length && !articles.length) return done()

  try {
    const accountId = (await getSession())?.accountId ?? null
    const { error } = await adminDb().rpc('record_views', {
      p_reader: readerCode({ accountId, ip: getClientIp(req), userAgent }),
      p_account: accountId,
      p_posts: posts,
      p_articles: articles,
    })
    if (error && error.code !== 'PGRST202') console.error('[views] record_views:', error.message)
  } catch (e) {
    console.error('[views] record:', e?.message)
  }
  return done()
}

export async function GET(req) {
  const params = new URL(req.url).searchParams
  const posts = cleanPostIds(params.get('posts')?.split(','))
  const articles = cleanArticleIds(params.get('articles')?.split(','))
  const session = posts.length || articles.length ? await getSession() : null
  const counts = session
    ? await ownViewCounts(adminDb(), session.accountId, { posts, articles })
    : { post: {}, article: {} }
  return NextResponse.json(counts, { headers: { 'Cache-Control': 'private, no-store' } })
}
