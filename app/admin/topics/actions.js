'use server'

// =============================================================================
//  app/admin/topics/actions.js — an admin reads or corrects an article's topic
//  (components/admin/TopicFixer). Shows on the next front page load. Re-checks
//  isAdmin server-side: a server action is a public endpoint.
// =============================================================================

import { revalidateTag } from 'next/cache'
import { getAuthedAccount } from '@/lib/authHelpers'
import { ARTICLES_RAIL_CACHE_TAG } from '@/lib/articleRail'
import { adminDb } from '@/lib/db'
import { isTopic } from '@/lib/topics'

/** The article's topic id, or null if it has none. */
export async function articleTopic(postId) {
  const acct = await getAuthedAccount()
  if (!acct?.isAdmin) throw new Error('Not authorized.')
  const { data, error } = await adminDb()
    .from('posts').select('topic').eq('id', String(postId)).maybeSingle()
  if (error) throw new Error(error.message)
  return data?.topic ?? null
}

export async function setArticleTopic(postId, topic) {
  const acct = await getAuthedAccount()
  if (!acct?.isAdmin) return { error: 'Not authorized.' }
  if (!isTopic(topic)) return { error: 'Not a topic.' }
  const { data, error } = await adminDb()
    .from('posts').update({ topic }).eq('id', String(postId)).select('id').maybeSingle()
  if (error) return { error: error.message }
  if (!data) return { error: 'Article not found.' }
  revalidateTag(ARTICLES_RAIL_CACHE_TAG)
  return { ok: true }
}
