export const runtime = 'nodejs'

import { NextResponse } from 'next/server'
import { adminDb } from '@/lib/db'
import { displayHandlesByAuthorId } from '@/lib/authorDisplayHandles'
import { ARTICLE_CARD_COLUMNS, articleCardFromRow } from '@/lib/articleCard'

/**
 * Resolve an on-site article slug to a shallow preview card. Used to hydrate the
 * card for a freshly-posted feed entry (the confirm route returns an undecorated
 * post, so the client fetches the card here) — server-rendered feeds get the
 * same shape attached in getFeed. `legacy=1` looks among the imported archive
 * articles (root URLs) instead. Returns 404 for unknown/unpublished slugs.
 */
export async function GET(request) {
  const slug = request.nextUrl.searchParams.get('slug')?.trim() ?? ''
  if (!slug) {
    return NextResponse.json({ ok: false, error: 'Missing slug.' }, { status: 400 })
  }

  const supabase = adminDb()
  const { data: row } = await supabase
    .from('posts')
    .select(ARTICLE_CARD_COLUMNS)
    .eq('slug', slug)
    .eq('published', true)
    .eq('legacy', request.nextUrl.searchParams.get('legacy') === '1')
    .maybeSingle()

  if (!row) {
    return NextResponse.json({ ok: false, error: 'Article not found.' }, { status: 404 })
  }

  const handleMap = await displayHandlesByAuthorId([row.author_id], supabase)

  return NextResponse.json({ ok: true, card: articleCardFromRow(row, handleMap) })
}
