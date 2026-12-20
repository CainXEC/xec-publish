// =============================================================================
//  app/api/translate/route.js — AI "Translate" for feed posts and articles.
//
//  Translate BY ID, never by client-supplied text: the server fetches the
//  content itself, so this endpoint can't be abused as a free translation proxy
//  on our API key. Articles run the SAME entitlement gate the reader uses
//  (preparePublicPostPageData), so a locked body is never translated for an
//  unentitled viewer — the client never holds the locked bytes.
//
//  Results are cached in Redis keyed by content hash + scope + language, so a
//  popular post in a given language is translated once, then served from cache.
//  A translation is an ephemeral, derived view — it never touches the on-chain
//  content hash / proof of writing.
// =============================================================================

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'
import { adminDb } from '@/lib/db'
import { getPublishedPostBySlug } from '@/lib/getPublishedPostBySlug'
import { preparePublicPostPageData } from '@/lib/preparePublicPostPageData'
import { contentHashHex } from '@/lib/feedProtocol'
import { stripImageMarkers } from '@/lib/feedImages'
import { splitForumContent } from '@/lib/forumPost'
import { getClientIp, rateLimit, getRedis } from '@/lib/rateLimit'
import { normalizeLang, langName } from '@/lib/translateLangs'
import { resolveCommenter } from '@/lib/commentGate'
import { translateArticleHtml, translatePlain } from '@/lib/translateText'
import { stripEgiftLink } from '@/lib/egiftLinks'

const CACHE_TTL_SECS = 7 * 24 * 60 * 60 // 7 days
// Bump when the model or prompt changes, so old cached translations are redone.
const CACHE_VERSION = 'v5'

async function cacheGet(key) {
  try {
    const redis = getRedis()
    if (!redis) return null
    const v = await redis.get(key)
    return typeof v === 'string' ? JSON.parse(v) : v ?? null
  } catch {
    return null // fail-open: treat as a miss
  }
}

async function cacheSet(key, value) {
  try {
    const redis = getRedis()
    if (!redis) return
    await redis.set(key, JSON.stringify(value), { ex: CACHE_TTL_SECS })
  } catch {
    /* ignore — caching is best-effort */
  }
}

export async function POST(request) {
  const ip = getClientIp(request)
  if (!(await rateLimit(ip, 20, 60, 'translate'))) {
    return NextResponse.json(
      { ok: false, error: 'Too many requests. Please slow down.' },
      { status: 429 },
    )
  }

  const body = await request.json().catch(() => ({}))
  const kind =
    body?.kind === 'article'
      ? 'article'
      : body?.kind === 'feed'
        ? 'feed'
        : body?.kind === 'comment'
          ? 'comment'
          : null
  const id = typeof body?.id === 'string' ? body.id.trim() : ''
  const lang = normalizeLang(body?.lang)

  if (!kind || !id) {
    return NextResponse.json({ ok: false, error: 'bad request' }, { status: 400 })
  }
  if (!lang) {
    return NextResponse.json({ ok: false, error: 'unsupported language' }, { status: 400 })
  }
  const targetName = langName(lang)

  // --- resolve the source text server-side, applying the paywall gate ---
  let sourceText = ''
  let sourceHtml = ''
  let title = ''
  let hash = ''
  let scope = 'pub'
  let pollOptions = null // [{ id, text }] when the feed post is a poll

  try {
    if (kind === 'feed') {
      const supabase = adminDb()
      const { data: post } = await supabase
        .from('feed_posts')
        .select('content, content_hash, title, deleted_at, card_kind, card_meta')
        .eq('txid', id)
        .maybeSingle()
      if (!post || post.deleted_at) {
        return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })
      }
      // A forum post stores `title \n\n body` in content; translate the TITLE and
      // BODY separately (like an article) so the client localizes both — otherwise
      // the whole combined blob lands in the body and the heading stays untranslated.
      const rawContent = typeof post.content === 'string' ? post.content : ''
      hash = post.content_hash || contentHashHex(rawContent)
      if (post.title != null) {
        title = post.title
        sourceText = splitForumContent(rawContent).body
      } else {
        sourceText = rawContent
      }
      // A poll's options live in card_meta, not the body — carry them so the
      // whole card localizes, not just the question. (Options are immutable, so
      // caching them under the question's content hash is safe.)
      if (post.card_kind === 'poll' && Array.isArray(post.card_meta?.options)) {
        pollOptions = post.card_meta.options
      }
      // A gift link shows as a card under the translation, not inside it.
      sourceText = stripEgiftLink(sourceText) || sourceText
      // Pictures show under the translation too — their markers aren't words.
      sourceText = stripImageMarkers(sourceText)
    } else if (kind === 'comment') {
      const supabase = adminDb()
      const { data: comment } = await supabase
        .from('comments')
        .select('content, content_hash, post_id, deleted_at')
        .eq('id', id)
        .maybeSingle()
      if (!comment || comment.deleted_at) {
        return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })
      }
      // Same gate a reader passes to SEE the comment: only an unlocked reader of
      // the comment's article may translate it (never a free translation proxy).
      const who = await resolveCommenter(request, String(comment.post_id), supabase)
      if (!who.ok) {
        return NextResponse.json({ ok: false, error: 'forbidden' }, { status: 403 })
      }
      sourceText = typeof comment.content === 'string' ? comment.content : ''
      hash = comment.content_hash || contentHashHex(sourceText)
      // Pictures show under the translation — their markers aren't words.
      sourceText = stripImageMarkers(sourceText)
    } else {
      // Current posts live at /posts/{slug} (legacy=false); imported legacy
      // posts at root /{slug} (legacy=true). Try both so the article page's
      // translate works either way.
      const data =
        (await getPublishedPostBySlug(id)) || (await getPublishedPostBySlug(id, true))
      if (!data) {
        return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })
      }
      const cookieStore = await cookies()
      const prepared = await preparePublicPostPageData(data, cookieStore)
      sourceHtml = prepared.initialBodyHtml ?? '' // public-only unless entitled
      title = prepared.initialPost?.title ?? ''
      scope = prepared.initialUnlocked ? 'full' : 'pub'
      // Hash the exact bytes we're about to translate (differs by scope).
      hash = contentHashHex(`${title}\n${sourceHtml}`)
    }
  } catch {
    return NextResponse.json({ ok: false, error: 'lookup failed' }, { status: 500 })
  }

  if (!sourceText && !sourceHtml && !title) {
    return NextResponse.json({ ok: false, error: 'nothing to translate' }, { status: 400 })
  }

  // --- cache ---
  const cacheKey = `pow:tr:${CACHE_VERSION}:${kind}:${hash}:${scope}:${lang}`
  const cached = await cacheGet(cacheKey)
  // A poll cached before option-translation shipped lacks `options` — treat that
  // as a miss so it re-translates with them (cacheSet overwrites). Everything
  // else serves straight from cache.
  if (cached && !(pollOptions?.length && !Array.isArray(cached.options))) {
    return NextResponse.json({ ok: true, lang, cached: true, ...cached })
  }

  // --- translate ---
  try {
    let payload
    let complete = true
    if (kind === 'feed' || kind === 'comment') {
      if (pollOptions?.length) {
        // Translate the question + every option in parallel; keep each option's
        // id so the client can swap labels in place.
        const [translated, ...optTexts] = await Promise.all([
          translatePlain(sourceText, targetName),
          ...pollOptions.map((o) => {
            const t = String(o?.text ?? '').trim()
            return t ? translatePlain(t, targetName) : Promise.resolve(t)
          }),
        ])
        payload = {
          translated,
          options: pollOptions.map((o, i) => ({ id: o.id, text: optTexts[i] || o.text })),
        }
      } else {
        // Forum posts carry a title — translate it alongside the body so the
        // heading localizes too. A plain feed post/comment has no title.
        const [translatedBody, translatedTitle] = await Promise.all([
          sourceText ? translatePlain(sourceText, targetName) : Promise.resolve(''),
          title ? translatePlain(title, targetName) : Promise.resolve(''),
        ])
        payload = {
          translated: translatedBody,
          ...(title ? { title: translatedTitle || title } : {}),
        }
      }
    } else {
      const { sanitizePostBodyHtml } = await import('@/lib/sanitizePostBodyHtml')
      const { articleImageHashes } = await import('@/lib/articleImages')
      const [article, translatedTitle] = await Promise.all([
        translateArticleHtml(sourceHtml, targetName, title),
        title ? translatePlain(title, targetName) : Promise.resolve(''),
      ])
      complete = article.complete
      // Re-sanitize the model output before it can reach the DOM. The pictures
      // allowed are exactly the ones the reader's (already paid- and
      // paywall-filtered) source HTML showed — the model never adds one.
      payload = {
        translated: sanitizePostBodyHtml(article.html, {
          images: articleImageHashes(sourceHtml),
        }),
        title: translatedTitle || title,
      }
    }
    if (!payload.translated && !payload.title) {
      return NextResponse.json({ ok: false, error: 'empty translation' }, { status: 502 })
    }
    // An article with a section that failed is still worth showing, but not
    // worth keeping: the next reader's request gets to try it again.
    if (complete) await cacheSet(cacheKey, payload)
    return NextResponse.json({ ok: true, lang, cached: false, ...payload })
  } catch (err) {
    const status = err?.status === 401 || err?.status === 403 ? 503 : 502
    return NextResponse.json({ ok: false, error: 'translation unavailable' }, { status })
  }
}
