'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import ActivityRail from '@/components/feed/ActivityRail'
import ArticleRail from '@/components/feed/ArticleRail'
import { DESKTOP_MIN } from '@/lib/liveRail'
import ComposeBox from '@/components/feed/ComposeBox'
import FeedPost, { MintDigestRow } from '@/components/feed/FeedPost'
import ForumDirectory from '@/components/feed/ForumDirectory'
import FeedTopbar from '@/components/feed/FeedTopbar'
import HomeReader from '@/components/feed/HomeReader'
import { useWideFrontPage } from '@/components/feed/useWideFrontPage'
import ThreadPane from '@/components/feed/ThreadPane'
import OnboardingStrip from '@/components/onboarding/OnboardingStrip'
import StarterXecCard from '@/components/onboarding/StarterXecCard'
import { getSeenMap, reorderBySeen } from '@/lib/feedSeenStore'
import { RANK_FORYOU_FEED } from '@/lib/feedMode'
import { FEED_CSS } from '@/components/feed/feedTheme'
import { isRestoreNavigation } from '@/components/ScrollToTopOnRouteChange'

export default function FeedClient({
  initialPosts = [],
  initialNextCursor = null,
  initialLoadError = null,
  viewerAccountId: initialViewerAccountId = null,
  isAuthor = false,
  initialCompose = '',
  focusCompose = false,
  initialScope = 'foryou',
  // Onboarding (walletless funnel): a brand-new, unfunded logged-in account is
  // `starterEligible` and sees the welcome-gift (faucet) card. Logged-out
  // visitors see the get-started strip, which promises the gift only while
  // `faucetOffer.open` (lib/faucetConfig.ts).
  starterEligible = false,
  faucetOffer = null,
}) {
  const [scope, setScope] = useState(initialScope) // 'foryou' | 'forums'

  // `?tab=forums` is a ONE-SHOT deep link (the "← Forums" back link) that opens
  // the Forums tab. Strip it from the address bar right after it's read, so the
  // URL never sticks in history/bookmarks/session-restore — otherwise the browser
  // keeps reopening the site at /?tab=forums instead of the default Feed.
  useEffect(() => {
    if (
      initialScope === 'forums' &&
      typeof window !== 'undefined' &&
      window.location.search.includes('tab=forums')
    ) {
      window.history.replaceState(null, '', window.location.pathname)
    }
    // Runs once on mount; initialScope is fixed for the page's lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // `?share=<text>` ("Share to feed") and `?compose=1` are one-shot too: they fill
  // or focus the composer once. Left in the address bar, every refresh filled the
  // box again, even after the post was made. The timeout lets Next's router take
  // over the history API first (its effect runs after ours); a change made before
  // that is undone by its next refresh.
  useEffect(() => {
    if (!(initialCompose || focusCompose)) return
    const t = setTimeout(() => {
      const url = new URL(window.location.href)
      url.searchParams.delete('share')
      url.searchParams.delete('compose')
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
    }, 0)
    return () => clearTimeout(t)
  }, [initialCompose, focusCompose])
  // The shared text, until it's posted: a composer opened after that (the phone
  // sheet, or coming back from Forums) starts empty.
  const [sharedText, setSharedText] = useState(initialCompose)
  // The reading pane: a front-page story OR a feed thread open in the center
  // column, as pure client state — the URL stays put (no history games; the
  // App Router treats pushState as a navigation and fights the scroll
  // restore). The feed below stays MOUNTED (hidden), so tabs/posts/scroll
  // all survive the detour; each pane's "Open full page ↗" link is the
  // shareable URL.
  const [pane, setPane] = useState(null) // {kind:'article',slug} | {kind:'thread',txid} | null
  const openSlug = pane?.kind === 'article' ? pane.slug : null
  const { wide, expanded, setWide, notePlace, paperRef } = useWideFrontPage({
    paneOpen: pane !== null,
    openSlug,
  })
  // Mobile: the top composer is hidden and replaced by a floating pen-nib button
  // that opens the composer as a bottom sheet. Desktop keeps the inline composer.
  const [composeOpen, setComposeOpen] = useState(false)
  // The FAB is FIXED to the bottom-right corner — but an inline reply/quote
  // composer (opened from a post further down the feed) now scrolls itself to
  // the middle of the screen so the keyboard can't cut it off (see ComposeBox),
  // which can land its own Pay button right under the FAB. Hide the FAB for as
  // long as any composer on the page is focused (same pow:composer-focus/blur
  // signal BottomNav already uses to get out of the way), so it never overlaps
  // the very button it exists to reach for.
  const [composerActive, setComposerActive] = useState(false)
  useEffect(() => {
    let hideTimer = null
    let focusCount = 0
    const apply = (active) => {
      if (hideTimer) {
        clearTimeout(hideTimer)
        hideTimer = null
      }
      if (active) setComposerActive(true)
      else hideTimer = setTimeout(() => setComposerActive(false), 80)
    }
    const onFocus = () => {
      focusCount += 1
      apply(true)
    }
    const onBlur = () => {
      focusCount = Math.max(0, focusCount - 1)
      if (focusCount === 0) apply(false)
    }
    window.addEventListener('pow:composer-focus', onFocus)
    window.addEventListener('pow:composer-blur', onBlur)
    return () => {
      window.removeEventListener('pow:composer-focus', onFocus)
      window.removeEventListener('pow:composer-blur', onBlur)
      if (hideTimer) clearTimeout(hideTimer)
    }
  }, [])
  // True while something (a pane, or the full-screen front page) covers the feed.
  const feedHiddenRef = useRef(wide)
  const feedScrollRef = useRef(0)
  // The pane is a WIDE-SHELL behavior: on phones a post click must keep
  // navigating to the thread page, where the browser back gesture works as
  // people expect. Same matchMedia gate the rails use.
  const [wideShell, setWideShell] = useState(false)
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1100px)')
    const update = () => setWideShell(mq.matches)
    update()
    mq.addEventListener('change', update)
    return () => mq.removeEventListener('change', update)
  }, [])

  const leaveFeed = useCallback(() => {
    // Only remember the feed position when it's the feed we're leaving — swapping
    // content inside an already-open pane (thread → thread) must not clobber it.
    if (!feedHiddenRef.current) feedScrollRef.current = window.scrollY
    feedHiddenRef.current = true
    notePlace()
    window.scrollTo(0, 0)
  }, [notePlace])

  const openPane = useCallback(
    (next) => {
      leaveFeed()
      setPane(next)
    },
    [leaveFeed],
  )

  const openStory = useCallback(
    (slug) => {
      if (slug) openPane({ kind: 'article', slug })
    },
    [openPane],
  )

  const openThread = useCallback(
    // `seed` is an optional optimistic post (e.g. a just-made quote) rendered in
    // the pane instantly while the real thread is fetched + reconciled.
    (txid, seed = null) => {
      const t = String(txid ?? '').trim().toLowerCase()
      if (/^[0-9a-f]{64}$/.test(t)) {
        openPane({ kind: 'thread', txid: t, seed: seed && seed.txid ? seed : null })
        setWide(false) // a thread belongs to the feed, so closing it goes there
      }
    },
    [openPane, setWide],
  )

  const backToFeed = useCallback(() => {
    feedHiddenRef.current = false
    notePlace()
    setWide(false)
    setPane(null)
    // Two restore attempts: the rAF can fire before the feed is back in the
    // DOM (the short reader clamps any scroll to ~0), so a second assert
    // runs after the swap has definitely laid out. No-op when the first won.
    const y = feedScrollRef.current
    requestAnimationFrame(() => window.scrollTo(0, y))
    setTimeout(() => window.scrollTo(0, y), 200)
  }, [notePlace, setWide])

  // The front page on its own, closing whatever was open beside it.
  const expandFrontPage = useCallback(() => {
    leaveFeed()
    setWide(true)
    setPane(null)
  }, [leaveFeed, setWide])

  // Closing an article goes back to wherever it was opened from.
  const closeReader = wide ? expandFrontPage : backToFeed

  // While reading, the PROOFOFWRITING banner means "back to the feed" — catch
  // it before the topbar's own handler (which would reload the page).
  useEffect(() => {
    if (!pane && !wide) return
    const onCapture = (e) => {
      if (e.target.closest?.('.wordmark')) {
        e.preventDefault()
        e.stopPropagation()
        backToFeed()
      }
    }
    document.addEventListener('click', onCapture, true)
    return () => document.removeEventListener('click', onCapture, true)
  }, [pane, wide, backToFeed])

  // The mobile Feed/Forums strip sticks directly under the sticky topbar. Pin it
  // to the topbar's EXACT rendered height (as a CSS var) so its resting position
  // and its stuck position are identical — otherwise a hardcoded offset that's a
  // hair off makes the space above the labels shift by a pixel the moment it
  // pins. Re-measures on resize + font-load reflow.
  useEffect(() => {
    const root = document.querySelector('.pow-feed')
    const bar = root?.querySelector('.topbar')
    if (!root || !bar) return
    const sync = () => {
      root.style.setProperty('--topbar-h', `${bar.getBoundingClientRect().height}px`)
    }
    sync()
    const ro = new ResizeObserver(sync)
    ro.observe(bar)
    window.addEventListener('resize', sync)
    if (document.fonts?.ready) document.fonts.ready.then(sync).catch(() => {})
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', sync)
    }
  }, [])
  // Paying to post mints a session; if we didn't have one at SSR time, the post
  // we just made proves who we are — adopt its account so delete shows at once.
  const [viewerAccountId, setViewerAccountId] = useState(initialViewerAccountId)
  const signedIn = viewerAccountId != null

  // Each tab keeps its own posts + keyset cursor so switching back doesn't
  // refetch. nextCursor is the opaque "fetch older than this" token from the
  // server; null means we've reached the end (no Load more).
  const [tabs, setTabs] = useState({
    foryou: {
      posts: initialPosts,
      nextCursor: initialNextCursor,
      error: initialLoadError,
      loaded: true,
    },
    // The Forums tab renders a directory (not a post feed); this slot exists only
    // so `tabs[scope]` is defined when the tab is active.
    forums: {
      posts: [],
      nextCursor: null,
      error: null,
      loaded: true,
    },
  })
  const [loading, setLoading] = useState(false)

  // "N new posts" banner for For You. Tracks the newest (created_at, id) among
  // posts already loaded — NOT the top of the displayed (ranked) order, since
  // ranking can put an older post above a newer one that's simply lower-scored;
  // using that would false-positive "new" on content already in hand. Polled
  // rather than pushed: at real post volume (~1/hour) a light interval is far
  // cheaper than a websocket for something this low-stakes.
  const foryouNewestRef = useRef(null)
  useEffect(() => {
    let best = null
    for (const p of tabs.foryou.posts) {
      if (!p || p.mintDigest || !p.created_at || !p.id) continue
      if (!best || p.created_at > best.t || (p.created_at === best.t && p.id > best.i)) {
        best = { t: p.created_at, i: p.id }
      }
    }
    foryouNewestRef.current = best
  }, [tabs.foryou.posts])

  const [newCount, setNewCount] = useState(0)
  const [loadingNew, setLoadingNew] = useState(false)

  const checkForNew = useCallback(async () => {
    const boundary = foryouNewestRef.current
    if (!boundary) return
    try {
      const qs = new URLSearchParams({ t: boundary.t, i: boundary.i })
      const res = await fetch(`/api/feed/new-count?${qs}`, { cache: 'no-store' })
      if (!res.ok) return
      const data = await res.json()
      setNewCount(data.count ?? 0)
    } catch {
      /* best-effort — the banner just stays as it was */
    }
  }, [])

  useEffect(() => {
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') void checkForNew()
    }, 45000)
    const onVisible = () => {
      if (document.visibilityState === 'visible') void checkForNew()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(interval)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [checkForNew])

  // Opportunistically nudge the reconcile sweep on load: it promotes provisional
  // (0-conf) posts/reactions once their tx finalizes and removes any that never
  // did. Fire-and-forget and rate-limited server-side; a Vercel Cron also runs
  // it, so this just keeps things tidy promptly regardless of cron cadence.
  useEffect(() => {
    fetch('/api/feed/reconcile', { cache: 'no-store' }).catch(() => {})
  }, [])

  const active = tabs[scope]

  const patchTab = useCallback((key, patch) => {
    setTabs((prev) => ({
      ...prev,
      [key]: typeof patch === 'function' ? patch(prev[key]) : { ...prev[key], ...patch },
    }))
  }, [])

  // Mobile has no reading pane to keep the feed mounted through (see the
  // wideShell note above) — tapping a post is a REAL navigation, so returning
  // via "← Feed" or the back gesture remounts this component from scratch,
  // and any "Load more" pages the reader had pulled in were plain client
  // state, gone. Cache them in sessionStorage and, on a genuine restore
  // navigation (isRestoreNavigation — a back/forward, or "← Feed"'s explicit
  // signal), swap them back in ONCE hydration is done (matching the SSR
  // markup on first paint avoids a hydration mismatch) so "page 2" is still
  // there instead of dropping the reader back at the bottom of page 1.
  const FEED_CACHE_KEY = 'pow:feedCache:foryou'
  useEffect(() => {
    if (typeof window === 'undefined' || !isRestoreNavigation()) return
    try {
      const raw = sessionStorage.getItem(FEED_CACHE_KEY)
      if (!raw) return
      const cached = JSON.parse(raw)
      if (Array.isArray(cached?.posts) && cached.posts.length > tabs.foryou.posts.length) {
        patchTab('foryou', (t) => ({ ...t, posts: cached.posts, nextCursor: cached.nextCursor ?? null }))
      }
    } catch {
      /* best-effort — worst case this "back" just lands on the fresh first page */
    }
    // Runs once on mount, right after the SSR-matching first paint.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    if (typeof window === 'undefined') return
    try {
      sessionStorage.setItem(
        FEED_CACHE_KEY,
        JSON.stringify({ posts: tabs.foryou.posts, nextCursor: tabs.foryou.nextCursor }),
      )
    } catch {
      /* best-effort — a full sessionStorage just means no cache for the next "back" */
    }
  }, [tabs.foryou.posts, tabs.foryou.nextCursor])

  // Freshness: float posts you've already SEEN (scrolled past on a prior visit)
  // below the unseen ones, so a return visit doesn't lead with the same post. The
  // seen map is snapshotted ONCE on mount (so the list can't reshuffle under you
  // as you scroll and mark new posts) and reused for load-more pages. Runs after
  // hydration (localStorage is client-only), so the SSR order paints first, then
  // the unseen-first reorder settles in — same as the viewer-state overlay.
  //
  // OFF while the feed is pure reverse-chronological (RANK_FORYOU_FEED=false):
  // the seen map changes as you read, so this reshuffle would make the sort look
  // different on every refresh — the opposite of a stable chronological feed. The
  // snapshot ref is still set so seen-tracking stays wired for the re-enable.
  const seenSnapshotRef = useRef(null)
  useEffect(() => {
    const snap = getSeenMap()
    seenSnapshotRef.current = snap
    if (!RANK_FORYOU_FEED) return
    if (Object.keys(snap).length === 0) return
    patchTab('foryou', (t) => ({ ...t, posts: reorderBySeen(t.posts, snap) }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // The For You feed is served from a shared, viewer-neutral cache, so its posts
  // arrive with like/repost/follow states blanked out. Once mounted (and whenever
  // the visible set changes), a signed-in viewer fetches just their own slice —
  // which of these posts they've liked/reposted and which authors they follow —
  // and we merge it in so the hearts and Follow buttons reflect reality. Keyed on
  // the txid set (not the post objects) so merging flags in doesn't re-trigger it.
  const foryouPosts = tabs.foryou.posts
  const foryouKey = foryouPosts.map((p) => p.txid).join(',')
  useEffect(() => {
    if (!signedIn || foryouPosts.length === 0) return
    let cancelled = false
    // The mint digest is a synthetic row (its txid is a made-up stable key, and
    // it has no author) — skip it; the server has no state to report for it.
    const realPosts = foryouPosts.filter((p) => !p.mintDigest)
    const txids = realPosts.map((p) => p.txid).filter(Boolean)
    // Include every account whose content is visible ON each post, not just the
    // post's own author: the cached feed is viewer-neutral, so a blocked account
    // can be the author of a teaser reply (topReply), a quoted post, a linked-post
    // embed, or the reply parent riding inside a NON-blocked post. Sending all of
    // them lets the server flag which are blocked, so we can scrub each embed below
    // (the outer post stays unless ITS author is blocked).
    const authorIds = [
      ...new Set(
        realPosts
          .flatMap((p) => [
            p.author_account_id,
            p.topReply?.author_account_id,
            p.quoted?.author_account_id,
            p.linkedPost?.author_account_id,
            p.parent?.author_account_id,
          ])
          .filter(Boolean),
      ),
    ]
    ;(async () => {
      try {
        const res = await fetch('/api/feed/viewer-state', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ txids, authorIds }),
        })
        if (!res.ok) return
        const data = await res.json()
        if (cancelled) return
        const liked = new Set(data.liked ?? [])
        const reposted = new Set(data.reposted ?? [])
        const followed = new Set(data.followed ?? [])
        const blocked = new Set(data.blocked ?? [])
        patchTab('foryou', (t) => ({
          ...t,
          // The cached feed is viewer-neutral, so it can include authors this
          // viewer has blocked (or who blocked them). Drop those here, then merge
          // the like/repost/follow flags onto what remains.
          posts: t.posts
            .filter((p) => !blocked.has(p.author_account_id))
            .map((p) => ({
              ...p,
              likedByViewer: liked.has(p.txid),
              repostedByViewer: reposted.has(p.txid),
              followedByViewer: followed.has(p.author_account_id),
              // The post stays (its own author isn't blocked), but scrub any
              // embed authored by a blocked account — teaser reply, quoted post,
              // linked-post embed, or reply parent.
              topReply: blocked.has(p.topReply?.author_account_id) ? null : p.topReply,
              quoted: blocked.has(p.quoted?.author_account_id) ? null : p.quoted,
              linkedPost: blocked.has(p.linkedPost?.author_account_id) ? null : p.linkedPost,
              parent: blocked.has(p.parent?.author_account_id) ? null : p.parent,
            })),
        }))
      } catch {
        /* overlay is best-effort; feed still renders without it */
      }
    })()
    return () => {
      cancelled = true
    }
    // foryouKey captures the visible txid set; foryouPosts is read fresh per run.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [foryouKey, signedIn, patchTab])

  const fetchScope = useCallback(
    async (key, cursor) => {
      const qs = new URLSearchParams()
      if (cursor) qs.set('cursor', cursor)
      if (key === 'following') qs.set('scope', 'following')
      const suffix = qs.toString()
      const res = await fetch(`/api/feed${suffix ? `?${suffix}` : ''}`, { cache: 'no-store' })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to load feed')
      return data
    },
    [],
  )

  const selectScope = useCallback(
    async (key) => {
      const reselect = key === scope
      setScope(key)
      // Forums is a directory, not a post feed — nothing to fetch here.
      if (key === 'forums') return
      // Re-tapping the active Feed tab refreshes it: jump to the top, pull a
      // fresh page 1, replace the posts, and clear the "new posts" pill.
      if (reselect) {
        if (loading) return
        if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' })
        setLoading(true)
        try {
          const data = await fetchScope(key, null)
          patchTab(key, {
            posts: data.posts ?? [],
            nextCursor: data.nextCursor ?? null,
            error: null,
            loaded: true,
          })
          setNewCount(0)
        } catch (e) {
          patchTab(key, { error: e?.message || 'Failed to refresh feed' })
        } finally {
          setLoading(false)
        }
        return
      }
      if (tabs[key].loaded || loading) return
      setLoading(true)
      try {
        const data = await fetchScope(key, null)
        patchTab(key, {
          posts: data.posts ?? [],
          nextCursor: data.nextCursor ?? null,
          error: null,
          loaded: true,
        })
      } catch (e) {
        patchTab(key, { error: e?.message || 'Failed to load feed', loaded: true })
      } finally {
        setLoading(false)
      }
    },
    [scope, tabs, loading, fetchScope, patchTab],
  )

  const prependPost = useCallback(
    (post) => {
      if (!post?.txid) return
      setSharedText('')
      if (post.author_account_id) {
        setViewerAccountId((cur) => cur ?? post.author_account_id)
      }
      // A new top-level post belongs to For You; also show it under Following
      // if it's already loaded (you follow yourself implicitly at the UI level).
      patchTab('foryou', (t) =>
        t.posts.some((p) => p.txid === post.txid) ? t : { ...t, posts: [post, ...t.posts] },
      )
      // Land the author on their new post: it sits at the top of the feed, so
      // bring the viewport up to it — a quote fired from deep in the feed would
      // otherwise slot in off-screen with nothing to show for the payment.
      if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0, behavior: 'smooth' })
      }
    },
    [patchTab],
  )

  // On mobile the inline composer is hidden, so a shared-draft link (?share=) or a
  // focus request must open the bottom-sheet composer instead. Desktop's inline
  // composer handles those itself (autoFocus), so only act at the mobile width.
  useEffect(() => {
    if (!(initialCompose || focusCompose)) return
    if (typeof window !== 'undefined' && window.matchMedia?.('(max-width:600px)').matches) {
      setComposeOpen(true)
    }
  }, [initialCompose, focusCompose])

  const removePost = useCallback(
    (txid) => {
      setTabs((prev) => {
        const next = {}
        for (const key of Object.keys(prev)) {
          next[key] = { ...prev[key], posts: prev[key].posts.filter((p) => p.txid !== txid) }
        }
        return next
      })
    },
    [],
  )

  // Blocking an account drops every post of theirs from both tabs at once (the
  // server-side filters keep them gone on the next fetch).
  const removeByAuthor = useCallback(
    (accountId) => {
      if (!accountId) return
      setTabs((prev) => {
        const next = {}
        for (const key of Object.keys(prev)) {
          next[key] = {
            ...prev[key],
            posts: prev[key].posts.filter((p) => p.author_account_id !== accountId),
          }
        }
        return next
      })
    },
    [],
  )

  const loadMore = useCallback(async () => {
    if (loading || !active.nextCursor) return
    setLoading(true)
    patchTab(scope, { error: null })
    try {
      const data = await fetchScope(scope, active.nextCursor)
      patchTab(scope, (t) => {
        const loaded = new Set(t.posts.map((p) => p.txid))
        let fresh = (data.posts ?? []).filter((p) => p?.txid && !loaded.has(p.txid))
        // Keep the unseen-first ordering going for load-more pages too (For You).
        // Off in reverse-chronological mode (see the mount effect above).
        if (RANK_FORYOU_FEED && scope === 'foryou' && seenSnapshotRef.current) {
          fresh = reorderBySeen(fresh, seenSnapshotRef.current)
        }
        return {
          ...t,
          posts: [...t.posts, ...fresh],
          nextCursor: data.nextCursor ?? null,
        }
      })
    } catch (e) {
      patchTab(scope, { error: e?.message || 'Failed to load more' })
    } finally {
      setLoading(false)
    }
  }, [loading, active, scope, fetchScope, patchTab])

  // Banner click: fetch the current top window and prepend whatever's genuinely
  // new (dedup by txid) ahead of what's already loaded, rather than replacing
  // the tab — a "Load more" still resumes from the same nextCursor after this.
  const loadNewer = useCallback(async () => {
    if (loadingNew) return
    setLoadingNew(true)
    try {
      const data = await fetchScope('foryou', null)
      patchTab('foryou', (t) => {
        const seen = new Set(t.posts.map((p) => p.txid))
        const fresh = (data.posts ?? []).filter((p) => p?.txid && !seen.has(p.txid))
        return fresh.length ? { ...t, posts: [...fresh, ...t.posts] } : t
      })
      setNewCount(0)
      if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch {
      /* leave the banner up so the user can retry */
    } finally {
      setLoadingNew(false)
    }
  }, [loadingNew, fetchScope, patchTab])

  return (
    <div className={`pow-feed has-rail live-shell${expanded ? ' paper-wide' : ''}`}>
      <style>{FEED_CSS}</style>

      <FeedTopbar signedIn={signedIn} isAuthor={isAuthor} liveRail />

      {/* Desktop shell: one grid — a slim front page on the left and the feed,
          much the wider, beside it. The top bar's live pill opens the activity
          rail on the right (lib/liveRail.js); below 1280px there's only room
          for two columns, so the front page makes way for it. Hidden rails aren't grid items, so
          each tier lays out cleanly; below 1100px this wrapper is a plain
          block and phones render exactly as before. */}
      <div className="feed-cols">
      <aside className="feed-paper" ref={paperRef} aria-label="The front page — long-form writing">
        <ArticleRail
          closedMinWidth={DESKTOP_MIN}
          currentSlug={openSlug}
          onOpenStory={openStory}
          expanded={expanded}
          onToggleExpanded={expanded ? backToFeed : expandFrontPage}
        />
      </aside>
      <main className="wrap feed-main">
        {pane?.kind === 'article' ? (
          <HomeReader key={pane.slug} slug={pane.slug} onClose={closeReader} onOpenStory={openStory} backLabel={wide ? '← Front page' : undefined} />
        ) : null}
        {pane?.kind === 'thread' ? (
          <ThreadPane
            txid={pane.txid}
            seed={pane.seed ?? null}
            onClose={closeReader}
            onOpenThread={wideShell ? openThread : undefined}
            onQuoted={prependPost}
          />
        ) : null}
        <div style={pane ? { display: 'none' } : undefined}>
        {/* The front page, reflowed above the feed below 1280px while the live
            rail is open (CSS-hidden whenever the side column carries it). Its own
            matchMedia gate means only one placement fetches at a time. */}
        <div className="feed-topstories">
          <ArticleRail variant="top" closedMinWidth={DESKTOP_MIN} onToggleExpanded={expandFrontPage} />
        </div>
        {/* Onboarding (Pieces 1 & 3): a logged-out visitor gets the get-started
            strip; a brand-new, unfunded logged-in account gets the claim card.
            Both sit at the very top of the feed column, above the composer. */}
        {scope !== 'forums' && !signedIn ? <OnboardingStrip offer={faucetOffer} /> : null}
        {scope !== 'forums' && signedIn && starterEligible ? (
          <StarterXecCard />
        ) : null}

        {/* The site-wide composer posts to the global Feed; on the Forums tab
            (a directory) there's no global post to make — you post inside a
            forum, on its own page — so it's hidden there. */}
        {scope !== 'forums' ? (
          <div className="feed-compose-inline">
            <ComposeBox
              action="post"
              onPosted={prependPost}
              initialContent={sharedText}
              autoFocus={Boolean(initialCompose) || focusCompose}
              allowOptimistic
              needsStarterXec={starterEligible}
            />
          </div>
        ) : null}

        <div className="tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={scope === 'foryou'}
            className={`tab${scope === 'foryou' ? ' on' : ''}`}
            onClick={() => void selectScope('foryou')}
          >
            Feed
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={scope === 'forums'}
            className={`tab${scope === 'forums' ? ' on' : ''}`}
            onClick={() => void selectScope('forums')}
          >
            Forums
          </button>
        </div>

        {scope === 'forums' ? (
          <ForumDirectory signedIn={signedIn} />
        ) : (
          <>
            {newCount > 0 ? (
              <div className="newposts">
                <button
                  type="button"
                  className="newposts-pill"
                  onClick={() => void loadNewer()}
                  disabled={loadingNew}
                >
                  {loadingNew ? (
                    <span className="newposts-label">Loading…</span>
                  ) : (
                    <>
                      <span className="newposts-chev" aria-hidden="true">↑</span>
                      <span className="newposts-label">
                        {newCount}
                        {newCount >= 50 ? '+' : ''} new post{newCount === 1 ? '' : 's'}
                      </span>
                    </>
                  )}
                </button>
              </div>
            ) : null}

            {active.error ? <div className="error">{active.error}</div> : null}

            {loading && !active.loaded ? (
              <div className="empty">Loading…</div>
            ) : active.posts.length === 0 ? (
              <div className="empty">No posts yet. Be the first to post.</div>
            ) : (
              <ul className="panel posts">
                {active.posts.map((post) =>
                  post.mintDigest ? (
                    <MintDigestRow key={post.txid} digest={post} />
                  ) : (
                    <FeedPost
                      key={post.txid}
                      post={post}
                      viewerAccountId={viewerAccountId}
                      onDeleted={removePost}
                      onQuoted={prependPost}
                      onBlocked={removeByAuthor}
                      mintVariant="compact"
                      onOpenThread={wideShell ? openThread : undefined}
                      markSeenOnView={scope === 'foryou'}
                    />
                  ),
                )}
              </ul>
            )}

            {active.nextCursor ? (
              <div className="loadmore">
                <button type="button" onClick={() => void loadMore()} disabled={loading} className="ghost">
                  {loading ? 'Loading…' : 'Load more'}
                </button>
              </div>
            ) : null}
          </>
        )}
        </div>
      </main>

      <aside className="feed-rail" id="live-rail" aria-label="Live on-chain activity">
        <ActivityRail
          collapsible
          onOpenThread={wideShell ? openThread : undefined}
          onOpenArticle={wideShell ? openStory : undefined}
        />
      </aside>
      </div>

      {/* Mobile compose button (CSS-hidden ≥600px): the POWR pen-nib on a neon
          disc, opening the composer as a bottom sheet. Hidden on the Forums tab,
          where posting happens inside a forum, not globally — and hidden while
          ANY composer is focused (see composerActive above), so it can't sit on
          top of a reply/quote composer's own Pay button. */}
      {scope !== 'forums' ? (
        <button
          type="button"
          className={`feed-fab${composerActive ? ' compose-active' : ''}`}
          aria-label="New post"
          onClick={() => setComposeOpen(true)}
        >
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path className="pnib" d="M4 20l1.2-4L15 6.2l2.8 2.8L8 18.8 4 20z" />
            <path className="pcut" d="M5.2 16L8 18.8" />
            <path className="pnib" d="M15 6.2l2-2a2 2 0 012.8 2.8l-2 2" />
          </svg>
        </button>
      ) : null}

      {composeOpen ? (
        <div className="feed-sheet-backdrop" onClick={() => setComposeOpen(false)}>
          <div className="feed-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="feed-sheet-head">
              <button
                type="button"
                className="feed-sheet-close"
                aria-label="Close"
                onClick={() => setComposeOpen(false)}
              >
                ✕
              </button>
            </div>
            <ComposeBox
              action="post"
              onPosted={(p) => {
                prependPost(p)
                setComposeOpen(false)
              }}
              initialContent={sharedText}
              autoFocus
              allowOptimistic
            />
          </div>
        </div>
      ) : null}
    </div>
  )
}
