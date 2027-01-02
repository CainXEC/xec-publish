export const runtime = 'nodejs'

import { NextResponse } from 'next/server'
import { rateLimit, getClientIp } from '@/lib/rateLimit'
import { adminDb } from '@/lib/db'
import { getAuthedAccount } from '@/lib/authHelpers'
import { cleanTopics } from '@/lib/topics'

/** Save the topics a signed-in reader wants first: { topics: ['stories', …] }, or none.
 *  Signed out is a 401, and the browser just remembers them itself
 *  (lib/favoriteTopics). */
export async function PUT(request) {
  const acct = await getAuthedAccount()
  if (!acct) return NextResponse.json({ error: 'You must be signed in.' }, { status: 401 })
  if (!(await rateLimit(getClientIp(request), 30, 60, 'favorite-topics'))) {
    return NextResponse.json({ error: 'Too many requests. Please slow down.' }, { status: 429 })
  }

  const body = await request.json().catch(() => null)
  const topics = cleanTopics(body?.topics)
  const { error } = await adminDb()
    .from('accounts')
    .update({ favorite_topics: topics })
    .eq('id', acct.accountId)
  if (error) return NextResponse.json({ error: 'Could not save your topics. Try again.' }, { status: 500 })
  return NextResponse.json({ ok: true, topics })
}
