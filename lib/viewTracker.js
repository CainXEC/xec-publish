'use client'
// =============================================================================
//  viewTracker.js — noticing that someone looked at a post or an article.
//
//  Post:    at least half of it on screen (or it fills half the screen, for posts
//           taller than that) for a full second.
//  Article: open, in the tab being looked at, for five seconds.
//
//  Views are reported in batches, every 15 seconds and when the reader leaves, so
//  a long scroll costs a few requests and not one per post. What was reported
//  today is remembered in this browser to save repeats; the server checks again.
// =============================================================================

import { useEffect, useState } from 'react'

const POST_MS = 1_000
const ARTICLE_MS = 5_000
const SEND_EVERY_MS = 15_000
const BATCH = 50
const KEY = 'pow_viewed'

const today = () => new Date().toISOString().slice(0, 10)

let reported = null // { day, ids: Set }
function reportedToday() {
  const day = today()
  if (reported?.day !== day) {
    let saved = null
    try {
      saved = JSON.parse(window.localStorage.getItem(KEY))
    } catch {
      /* storage blocked: only this page load is remembered */
    }
    reported = { day, ids: new Set(saved?.day === day && Array.isArray(saved.ids) ? saved.ids : []) }
  }
  return reported
}

const queue = new Map() // "kind:id" -> [kind, id]
let timer = null
let listening = false

function send() {
  clearTimeout(timer)
  timer = null
  while (queue.size) {
    const batch = [...queue.values()].slice(0, BATCH)
    for (const [kind, id] of batch) queue.delete(`${kind}:${id}`)
    const body = JSON.stringify({
      posts: batch.filter(([k]) => k === 'post').map(([, id]) => id),
      articles: batch.filter(([k]) => k === 'article').map(([, id]) => id),
    })
    // keepalive lets it finish after the page is gone.
    fetch('/api/views', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      keepalive: true,
    }).catch(() => {})
  }
  try {
    const { day, ids } = reportedToday()
    window.localStorage.setItem(KEY, JSON.stringify({ day, ids: [...ids].slice(-1000) }))
  } catch {
    /* storage blocked or full */
  }
}

function recordView(kind, id) {
  const { ids } = reportedToday()
  const key = `${kind}:${id}`
  if (ids.has(key)) return
  ids.add(key)
  queue.set(key, [kind, id])
  if (!listening) {
    listening = true
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden' && queue.size) send()
    })
    window.addEventListener('pagehide', () => {
      if (queue.size) send()
    })
  }
  timer ??= setTimeout(send, SEND_EVERY_MS)
}

/** Runs `onSeen` once `isOnScreen()` has held for `ms` without a break. Call
 *  `check` whenever that may have changed; `stop` when done. */
function dwell(ms, isOnScreen, onSeen) {
  let wait = null
  const check = () => {
    const on = document.visibilityState === 'visible' && isOnScreen()
    if (on && wait == null) {
      wait = setTimeout(() => {
        stop()
        onSeen()
      }, ms)
    } else if (!on && wait != null) {
      clearTimeout(wait)
      wait = null
    }
  }
  const stop = () => {
    clearTimeout(wait)
    document.removeEventListener('visibilitychange', check)
  }
  document.addEventListener('visibilitychange', check)
  return { check, stop }
}

const isRobot = () => typeof navigator !== 'undefined' && navigator.webdriver === true

/** Count a feed post when the element in `ref` is really looked at. */
export function usePostView(ref, txid, enabled = true) {
  useEffect(() => {
    const el = ref.current
    if (!enabled || !txid || !el || isRobot() || typeof IntersectionObserver === 'undefined') return undefined
    if (reportedToday().ids.has(`post:${txid}`)) return undefined
    let visible = false
    const watch = dwell(POST_MS, () => visible, () => {
      io.disconnect()
      recordView('post', txid)
    })
    const io = new IntersectionObserver(
      (entries) => {
        const e = entries[entries.length - 1]
        const screen = e.rootBounds?.height ?? window.innerHeight
        visible = e.isIntersecting && (e.intersectionRatio >= 0.5 || e.intersectionRect.height >= screen / 2)
        watch.check()
      },
      // Many steps, because a very tall post fills the screen at a small ratio.
      { threshold: Array.from({ length: 21 }, (_, i) => i / 20) },
    )
    io.observe(el)
    return () => {
      io.disconnect()
      watch.stop()
    }
  }, [ref, txid, enabled])
}

/** Count an article while the component that shows it is mounted. */
export function useArticleView(articleId, enabled = true) {
  useEffect(() => {
    if (!enabled || !articleId || isRobot()) return undefined
    if (reportedToday().ids.has(`article:${articleId}`)) return undefined
    const watch = dwell(ARTICLE_MS, () => true, () => recordView('article', articleId))
    watch.check()
    return watch.stop
  }, [articleId, enabled])
}

// --- an author's own counts --------------------------------------------------
// Everyone else's number comes with the page. An author also sees the low ones,
// fetched here in one request for everything on screen.

let asking = null // { posts: Set, articles: Set, answer: Promise }
function askOwn(kind, id) {
  if (!asking) {
    const ask = { post: new Set(), article: new Set() }
    ask.answer = new Promise((resolve) => setTimeout(resolve, 50)).then(async () => {
      asking = null
      const q = new URLSearchParams({ posts: [...ask.post].join(','), articles: [...ask.article].join(',') })
      const res = await fetch(`/api/views?${q}`, { cache: 'no-store' })
      return res.ok ? res.json() : null
    })
    asking = ask
  }
  asking[kind].add(id)
  const { answer } = asking
  if (asking[kind].size >= BATCH) asking = null
  return answer
}

/** The count to show: the public one, or for the author the real one. */
export function useViewCount(kind, id, publicCount, isOwn) {
  const [own, setOwn] = useState(null)
  useEffect(() => {
    if (!isOwn || !id) return undefined
    let alive = true
    askOwn(kind, id)
      .then((counts) => alive && setOwn(counts?.[kind]?.[id] ?? null))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [kind, id, isOwn])
  return (isOwn ? own : null) ?? publicCount ?? null
}
