'use server'

// =============================================================================
//  app/admin/top-story/actions.js — pick or clear the front page's top story
//  (sql/top_story.sql). Shows on the next front page load. Re-checks isAdmin
//  server-side — a server action is a public endpoint, the page's notFound()
//  gate is not enough.
// =============================================================================

import { revalidatePath, revalidateTag } from 'next/cache'
import { getAuthedAccount } from '@/lib/authHelpers'
import { ARTICLES_RAIL_CACHE_TAG } from '@/lib/articleRail'
import { adminDb } from '@/lib/db'

/** An article's link, or just its slug -> the slug. */
function slugFrom(input) {
  const path = String(input ?? '').trim().split(/[?#]/)[0].replace(/\/+$/, '')
  const last = path.slice(path.lastIndexOf('/') + 1)
  try {
    return decodeURIComponent(last)
  } catch {
    return last
  }
}

function refresh() {
  revalidateTag(ARTICLES_RAIL_CACHE_TAG)
  revalidatePath('/admin/top-story')
}

/** Whether this article is the current pick (false for everyone but admins). */
export async function isTopStory(slug) {
  const acct = await getAuthedAccount()
  if (!acct?.isAdmin) return false
  const { data } = await adminDb().from('top_story').select('posts(slug)').maybeSingle()
  return Boolean(data?.posts) && data.posts.slug === slug
}

export async function setTopStory(_prev, formData) {
  const acct = await getAuthedAccount()
  if (!acct?.isAdmin) return { error: 'Not authorized.' }
  const slug = slugFrom(formData.get('article'))
  if (!slug) return { error: 'Paste an article’s link.' }

  const db = adminDb()
  const { data: posts, error: findError } = await db
    .from('posts').select('id, title').eq('slug', slug).eq('published', true).limit(1)
  if (findError) return { error: findError.message }
  const post = posts?.[0]
  if (!post) return { error: 'No published article has that link.' }

  const { error } = await db.from('top_story').upsert(
    { only_row: true, post_id: post.id, chosen_by: acct.accountId, chosen_at: new Date().toISOString() },
    { onConflict: 'only_row' },
  )
  if (error) return { error: error.message }
  refresh()
  return { ok: `“${post.title}” is the top story.` }
}

export async function clearTopStory() {
  const acct = await getAuthedAccount()
  if (!acct?.isAdmin) return { error: 'Not authorized.' }
  const { error } = await adminDb().from('top_story').delete().eq('only_row', true)
  if (error) return { error: error.message }
  refresh()
  return { ok: 'There’s no top story now.' }
}
