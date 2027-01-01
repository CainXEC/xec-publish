'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { requestScrollRestoreOnNextNav } from '@/components/ScrollToTopOnRouteChange'
import ComposeBox from '@/components/feed/ComposeBox'
import FeedPost from '@/components/feed/FeedPost'
import PostCopyLink from '@/components/feed/PostCopyLink'
import PostManageIcons from '@/components/feed/PostManageIcons'
import FeedTopbar from '@/components/feed/FeedTopbar'
import ActivityRail from '@/components/feed/ActivityRail'
import ArticleRail from '@/components/feed/ArticleRail'
import { DESKTOP_MIN } from '@/lib/liveRail'
import EngagementBar from '@/components/feed/EngagementBar'
import QuotedEmbed from '@/components/feed/QuotedEmbed'
import LinkedPostEmbed from '@/components/feed/LinkedPostEmbed'
import ArticleCard, { useArticleCard } from '@/components/feed/ArticleCard'
import FeedBody from '@/components/feed/FeedBody'
import MintCard from '@/components/feed/MintCard'
import PollCard from '@/components/feed/PollCard'
import TranslateButton from '@/components/TranslateButton'
import LineIcon from '@/components/LineIcon'
import ViewCount from '@/components/ViewCount'
import { usePostView } from '@/lib/viewTracker'
import OnboardingStrip from '@/components/onboarding/OnboardingStrip'
import { getTranslation } from '@/lib/translateStore'
import { isSelectingWithin, wasDrag } from '@/lib/selectionGuard'
import {
  getMyPinnedTxid,
  setMyPinnedTxid,
  seedMyPinnedTxid,
  subscribePinned,
  hydratePinned,
} from '@/lib/pinnedStore'
import { articleTextWithoutLink } from '@/lib/articleLinks'
import { withoutArticleTitle } from '@/lib/storyPost'
import { extractFeedPostTxid, stripFeedPostLink } from '@/lib/contentLinks'
import { extractForumSlug, stripForumLink } from '@/lib/forumLinks'
import { youTubeIdForPost, stripYouTubeLink } from '@/lib/youtubeLinks'
import ForumCard from '@/components/feed/ForumCard'
import ForumComments from '@/components/feed/ForumComments'
import YouTubeEmbed from '@/components/feed/YouTubeEmbed'
import { xPostIdForPost, stripXPostLink } from '@/lib/xLinks'
import XEmbed from '@/components/feed/XEmbed'
import FeedImages from '@/components/feed/FeedImages'
import { imageHashesForPost, stripImageMarkers } from '@/lib/feedImages'
import { egiftHrefForPost, stripEgiftLink } from '@/lib/egiftLinks'
import EgiftEmbed from '@/components/feed/EgiftEmbed'
import { FEED_ACTION } from '@/lib/feedProtocol'
import { useConfirmDialog } from '@/components/ConfirmDialog'
import Avatar from '@/components/Avatar'
import { FEED_CSS } from '@/components/feed/feedTheme'

/** Strip both on-site link kinds (article + feed post) from displayed text — each
 *  is shown as its own embed/card, so the raw URL is redundant. Picture markers
 *  go too: the pictures render as a grid under the text. */
function displayTextFor(content, articleCard) {
  let text = articleTextWithoutLink(content, articleCard)
  text = extractFeedPostTxid(text) ? stripFeedPostLink(text) : text
  text = extractForumSlug(text) ? stripForumLink(text) : text
  return stripImageMarkers(text)
}

function truncateAddress(addr) {
  const t = String(addr ?? '').trim()
  if (t.length <= 16) return t
  return `${t.slice(0, 10)}…${t.slice(-4)}`
}

function timeAgo(iso) {
  if (!iso) return ''
  const then = new Date(iso).getTime()
  if (Number.isNaN(then)) return ''
  const secs = Math.max(0, Math.floor((Date.now() - then) / 1000))
  if (secs < 60) return `${secs}s`
  const mins = Math.floor(secs / 60)
  if (mins < 60) return `${mins}m`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h`
  const days = Math.floor(hrs / 24)
  if (days < 7) return `${days}d`
  // Pinned locale + UTC so SSR and client hydrate identical text (#418).
  return new Date(iso).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  })
}

function ThreadByline({ identity, color = null, avatar = null }) {
  const id = typeof identity === 'string' ? identity.trim() : ''
  if (id.startsWith('@')) {
    // Carry the holder's chosen handle color (the same `--hc` var FeedPost's
    // Byline uses); without it the byline falls back to the default neon, which
    // is why the color used to "revert to green" on the focused/ancestor posts.
    return (
      <Link
        href={`/@${id.slice(1)}`}
        className="byline"
        style={color ? { '--hc': color } : undefined}
      >
        <Avatar picture={avatar} handle={id} tile />
        {id.slice(1)}
      </Link>
    )
  }
  // A handle-less author still has a profile at /@<address> — link it too.
  return (
    <Link href={`/@${id.replace(/^ecash:/i, '')}`} className="addr" title={id}>
      <Avatar tile />
      {truncateAddress(id)}
    </Link>
  )
}

/**
 * One post in the ancestor chain above the focused post. Twitter-style: a left
 * rail with a node dot and a connecting line down to the next post. The whole
 * card navigates to that post's own thread.
 */
// An ancestor's body with each embedded link's raw URL removed (the embed below
// IS the link).
function ancestorText(content, ytId, xId, articleCard) {
  let text = displayTextFor(content, articleCard)
  if (ytId) text = stripYouTubeLink(text)
  if (xId) text = stripXPostLink(text)
  return stripEgiftLink(text)
}

function AncestorNode({ post, top = false, onOpenThread = null }) {
  const router = useRouter()
  const textRef = useRef(null)
  const [expanded, setExpanded] = useState(false)
  const [clamped, setClamped] = useState(false)
  // Ancestor posts embed their YouTube video — replies too (consistent with
  // the reply rows and their +1000 XEC surcharge).
  const ancestorYtId = youTubeIdForPost(post)
  const ancestorXId = xPostIdForPost(post)

  // Keep a translated parent translated: if the viewer has translated this post,
  // show that translation here too. Ancestors used to always render the original,
  // so opening a reply reverted a translated parent to its source language. Same
  // in-memory store the focused post and feed rows use, re-applied on mount.
  const [tr, setTr] = useState(null)
  useEffect(() => {
    setTr(getTranslation('feed', post.txid)?.translated ?? null)
  }, [post.txid])

  // The body is capped at 6 lines by CSS (.ttext). Detect when that cap is
  // actually hiding text so "Show more" only appears on a genuinely long parent
  // — letting you expand it in place instead of having to open its thread.
  useEffect(() => {
    const el = textRef.current
    if (!el || expanded) return
    setClamped(el.scrollHeight > el.clientHeight + 1)
  }, [expanded, post.content, tr])

  const go = (e) => {
    if (e.target.closest('a, button')) return
    // Highlighting the parent's text to copy it ends in a click — not a tap.
    if (wasDrag(e) || isSelectingWithin(e.currentTarget)) return
    if (onOpenThread) {
      onOpenThread(post.txid)
      return
    }
    router.push(`/feed/${post.txid}`)
  }
  return (
    <div
      className={`tnode linedown${top ? '' : ' lineup'}`}
      onClick={go}
      role="link"
      tabIndex={0}
      style={{ cursor: 'pointer' }}
    >
      <div className="trail">
        <span className="tdot" />
      </div>
      <div className="tbody">
        <div className="tmeta">
          <ThreadByline
            identity={post.displayIdentity ?? post.author_identity}
            color={post.displayColor}
            avatar={post.displayAvatar}
          />
          <span aria-hidden className="dot">
            ·
          </span>
          {/* Relative time is Date.now()-based → SSR/hydration can disagree at a
              boundary; suppress that mismatch (same as FeedPost). */}
          <span className="time" suppressHydrationWarning>{timeAgo(post.created_at)}</span>
        </div>
        {!post.deleted && post.title ? <p className="tnode-title">{post.title}</p> : null}
        <p ref={textRef} className={`ttext${expanded ? ' expanded' : ''}`}>
          {post.deleted ? (
            <span className="tombstone">This post was deleted.</span>
          ) : (
            <FeedBody
              text={tr ?? ancestorText(post.content, ancestorYtId, ancestorXId, post.articleCard)}
            />
          )}
        </p>
        {!post.deleted && (clamped || expanded) ? (
          <button
            type="button"
            className="showmore"
            onClick={() => setExpanded((s) => !s)}
          >
            {expanded ? 'Show less' : 'Show more'}
          </button>
        ) : null}
        <FeedImages hashes={imageHashesForPost(post)} />
        {post.quoted_txid ? (
          <QuotedEmbed post={post.quoted ?? null} onOpenThread={onOpenThread} />
        ) : null}
        {!post.deleted && !post.quoted_txid && extractFeedPostTxid(post.content) ? (
          <LinkedPostEmbed
            linkedPost={post.linkedPost}
            content={post.content}
            onOpenThread={onOpenThread}
          />
        ) : null}
        {!post.deleted ? (
          <ArticleCard card={post.articleCard ?? null} content={post.content} />
        ) : null}
        {!post.deleted ? (
          <ForumCard card={post.forumCard ?? null} content={post.content} />
        ) : null}
        {!post.deleted && ancestorYtId ? <YouTubeEmbed id={ancestorYtId} /> : null}
        {!post.deleted && ancestorXId ? <XEmbed id={ancestorXId} /> : null}
        <EgiftEmbed href={egiftHrefForPost(post)} />
      </div>
    </div>
  )
}

export default function FeedThreadClient({
  initialPost,
  initialAncestors = [],
  initialReplies = [],
  viewerAccountId: initialViewerAccountId = null,
  isAuthor = false,
  // Set when this thread is a forum post (or a reply within one): renders a
  // "← /f/<slug>" back link so the thread returns to its forum, not the feed.
  forumSlug = null,
  // Logged-out get-started strip: the server's faucetOffer() (lib/faucetConfig.ts).
  faucetOffer = null,
  // Reading-pane hosting: embedded=true renders just the thread (no page
  // chrome — the host owns the shell), and onOpenThread swaps the pane to
  // another thread instead of navigating (ancestors, replies, quote-jumps).
  embedded = false,
  onOpenThread = null,
  // The host's own "a new top-level post exists" hook (FeedClient's
  // prependPost) — a quote made in here is a new top-level post same as one
  // made from the main list, so the feed underneath the pane needs it too,
  // not just this thread's own swapped-in view. Optional: the standalone
  // thread page has no feed list to update.
  onQuoted = null,
}) {
  const router = useRouter()
  const [replies, setReplies] = useState(initialReplies)
  const [viewerAccountId, setViewerAccountId] = useState(initialViewerAccountId)
  const [rootDeleted, setRootDeleted] = useState(Boolean(initialPost?.deleted))
  const [deletingRoot, setDeletingRoot] = useState(false)
  const [confirmDialog, confirmDialogNode] = useConfirmDialog()
  // The reply composer is ALWAYS up on a thread page, regardless of forum-ness
  // or how many replies already exist — replying is the primary reason you
  // opened it, so it shouldn't take an extra click on 💬 first. Skipped only
  // for a deleted root (nothing to reply to). The pane keys this component by
  // txid, so swapping threads re-evaluates it.
  const [showReply, setShowReply] = useState(!initialPost?.deleted)
  // Auto-opening must NOT steal focus — on mobile that would throw the keyboard up
  // over a post you came to read. Only an explicit tap on 💬 focuses the box.
  const [replyFocus, setReplyFocus] = useState(false)
  const [showQuote, setShowQuote] = useState(false)
  // The posts that quote THIS post, loaded on demand when the reader opens the
  // "N quotes" section (null = not fetched yet).
  const [quotes, setQuotes] = useState(null)
  const [quotesOpen, setQuotesOpen] = useState(false)
  const [quotesLoading, setQuotesLoading] = useState(false)
  const [translated, setTranslated] = useState(null)
  // A forum post's translated TITLE (null = show the original title).
  const [translatedTitle, setTranslatedTitle] = useState(null)
  // Poll option labels from a translation ([{id,text}]); null = show originals.
  const [translatedOptions, setTranslatedOptions] = useState(null)

  // Add a reply to the thread + close the box. Idempotent by txid: a pocket reply
  // shows optimistically the instant it broadcasts (its recording is handed to a
  // background confirm), so this fires once, but the dedup keeps it safe either way.
  const addReply = useCallback((reply) => {
    setShowReply(false)
    if (!reply?.txid) return
    if (reply.author_account_id) {
      setViewerAccountId((cur) => cur ?? reply.author_account_id)
    }
    setReplies((prev) => (prev.some((r) => r.txid === reply.txid) ? prev : [...prev, reply]))
  }, [])

  const removeReply = useCallback((txid) => {
    setReplies((prev) => prev.filter((r) => r.txid !== txid))
  }, [])

  // Delete one's own forum comment: confirm, soft-delete on the server, then drop
  // it from the tree (its children orphan-promote to keep the discussion intact).
  const deleteComment = useCallback(
    async (txid) => {
      if (
        !(await confirmDialog('Delete this comment? The on-chain record stays, but it will be removed here.', {
          confirmLabel: 'Delete',
        }))
      ) {
        return
      }
      try {
        const res = await fetch(`/api/feed/${txid}`, { method: 'DELETE' })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(data.error || 'Failed to delete')
        removeReply(txid)
      } catch (e) {
        window.alert(e?.message || 'Failed to delete')
      }
    },
    [confirmDialog, removeReply],
  )

  // Blocking a replier drops all of their replies from the thread at once.
  const removeReplyAuthor = useCallback((accountId) => {
    if (!accountId) return
    setReplies((prev) => prev.filter((r) => r.author_account_id !== accountId))
  }, [])

  // A quote is a new top-level post. In a reading pane (onOpenThread set), swap
  // the pane to its thread. On the STANDALONE thread page there's no pane to
  // swap — land back on the main feed (where the fresh quote sorts to the top)
  // rather than the quote's own bare permalink page, which read as "lost" the
  // post you were just viewing for a page with nothing else on it.
  const handleQuoted = useCallback(
    (quote) => {
      setShowQuote(false)
      if (!quote?.txid) return
      // The pane swap is a view change, not a data change — the feed list
      // underneath still needs the new quote or it's missing until a refresh
      // once the pane closes. onQuoted covers that independent of which
      // branch below runs.
      onQuoted?.(quote)
      // Hand the optimistic quote straight to the pane so it renders INSTANTLY
      // (the pane reconciles with the real thread once its row lands) — no
      // "Pulling the thread…" wait on your own just-made quote.
      if (onOpenThread) onOpenThread(quote.txid, quote)
      else router.push('/')
    },
    [router, onOpenThread, onQuoted],
  )

  // Mobile's "← Feed": there's no pane to just close (that's desktop's version
  // of this button, in ThreadPane), so this does a real navigation back to the
  // feed — but flags the next route change to RESTORE scroll instead of
  // starting at the top, same as an actual back-navigation would (see
  // ScrollToTopOnRouteChange). Only rendered on the standalone page
  // (embedded/pane hosts already have their own "← Feed" close button).
  const goToFeed = useCallback(() => {
    requestScrollRestoreOnNextNav()
    router.push('/')
  }, [router])

  const post = initialPost

  // Toggle the "N quotes" section; fetch the quoting posts the first time it opens.
  const toggleQuotes = useCallback(async () => {
    const next = !quotesOpen
    setQuotesOpen(next)
    if (!next || quotes !== null || quotesLoading) return
    setQuotesLoading(true)
    try {
      const res = await fetch(`/api/feed/quotes/${encodeURIComponent(post.txid)}`, {
        cache: 'no-store',
      })
      const data = await res.json()
      setQuotes(Array.isArray(data.posts) ? data.posts : [])
    } catch {
      setQuotes([])
    } finally {
      setQuotesLoading(false)
    }
  }, [quotesOpen, quotes, quotesLoading, post?.txid])

  const removeQuote = useCallback((txid) => {
    setQuotes((prev) => (prev ? prev.filter((q) => q.txid !== txid) : prev))
  }, [])

  // Looked up here when the page didn't bring it, so the text can drop the title too.
  const articleCard = useArticleCard(post?.articleCard ?? null, rootDeleted ? '' : (post?.content ?? ''))
  const ancestors = initialAncestors
  const hasAncestors = ancestors.length > 0

  // A reply notification links to #post-<the reply's own txid>. In a forum
  // thread that reply is buried in ForumComments' nested tree (which owns its
  // own jump there, below). Everywhere else the reply IS the focused post
  // rendered here — but "the focused post" isn't necessarily at the top of the
  // page: any ancestors above it push it down, and a client-side <Link>
  // transition (how every notification click actually gets here) doesn't
  // reliably auto-scroll to a URL hash the way a full page load does. So scroll
  // it into view ourselves, same as the forum case, instead of assuming it's
  // already in the viewport.
  const [jumpHighlight, setJumpHighlight] = useState(false)
  useEffect(() => {
    if (forumSlug || !post?.txid) return
    if (window.location.hash !== `#post-${post.txid}`) return
    const el = document.getElementById(`post-${post.txid}`)
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    setJumpHighlight(true)
    const t = setTimeout(() => setJumpHighlight(false), 1600)
    return () => clearTimeout(t)
  }, [post?.txid, forumSlug])

  const isOwnRoot =
    !rootDeleted && !!viewerAccountId && post?.author_account_id === viewerAccountId

  const rootElRef = useRef(null)
  usePostView(rootElRef, post?.txid, !rootDeleted && !isOwnRoot)

  const handleDeleteRoot = async () => {
    if (deletingRoot) return
    if (
      !(await confirmDialog('Delete this post? The on-chain record stays, but it will be removed from the feed.', {
        confirmLabel: 'Delete',
      }))
    ) {
      return
    }
    setDeletingRoot(true)
    try {
      const res = await fetch(`/api/feed/${post.txid}`, { method: 'DELETE' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Failed to delete')
      setRootDeleted(true)
    } catch (e) {
      window.alert(e?.message || 'Failed to delete')
      setDeletingRoot(false)
    }
  }

  // Pin / unpin this post to the top of your profile, right from its own page.
  // Optimistic so the button flips instantly (mirrors FeedPost).
  const [pinBusy, setPinBusy] = useState(false)
  // Shared pin store (see FeedPost / lib/pinnedStore) — one source of truth for
  // the viewer's pinned txid, so the button is right here too and survives reload.
  const [myPinned, setMyPinned] = useState(
    () => getMyPinnedTxid() ?? (isOwnRoot && post?.isPinned ? post.txid : null),
  )
  useEffect(() => {
    if (isOwnRoot && post?.isPinned) seedMyPinnedTxid(post.txid)
    void hydratePinned()
    return subscribePinned(setMyPinned)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const pinned = isOwnRoot && !!post?.txid && myPinned === post.txid
  const handlePinRoot = async () => {
    if (pinBusy) return
    const next = !pinned
    const prev = getMyPinnedTxid()
    setPinBusy(true)
    setMyPinnedTxid(next ? post.txid : null)
    try {
      const res = await fetch('/api/feed/pin', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(next ? { txid: post.txid, pinned: true } : { pinned: false }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Failed to update pin')
    } catch (e) {
      setMyPinnedTxid(prev)
      window.alert(e?.message || 'Could not update pin')
    } finally {
      setPinBusy(false)
    }
  }

  // Pinned locale + UTC (with a zone label) so SSR and client hydrate
  // identical text (#418).
  const createdAt = post?.created_at
    ? new Date(post.created_at).toLocaleString('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'UTC',
        timeZoneName: 'short',
      })
    : ''

  const content = (
    <>
        {forumSlug ? (
          <Link href={`/f/${forumSlug}`} className="forumhead-back">
            ← /f/{forumSlug}
          </Link>
        ) : !embedded ? (
          <button type="button" className="hr-back threadhead-back" onClick={goToFeed}>
            ← Feed
          </button>
        ) : null}
        <div className="thread">
          {ancestors.map((a, i) => (
            <AncestorNode key={a.txid} post={a} top={i === 0} onOpenThread={onOpenThread} />
          ))}

          {/* Focused post: emphasized, X-style — pulled out of the rail indent so
              it spans full width (content aligned to the dot), with the dot, byline
              and timestamp all on one line above the body. */}
          <article
            ref={rootElRef}
            id={post?.txid ? `post-${post.txid}` : undefined}
            className={`tnode focused${hasAncestors ? ' lineup' : ''}${forumSlug ? ' forumpost' : ''}${jumpHighlight ? ' pow-jump' : ''}`}
          >
            <div className="tbody">
              {forumSlug ? (
                <Link href={`/f/${forumSlug}`} className="forumpost-tag">
                  {post.action === FEED_ACTION.REPLY ? 'Comment in' : 'Posted in'} /f/{forumSlug}
                </Link>
              ) : null}
              <div className="tmeta">
                <span aria-hidden className="tdot" />
                <ThreadByline
                  identity={post.displayIdentity ?? post.author_identity}
                  color={post.displayColor}
                  avatar={post.displayAvatar}
                />
                <span aria-hidden className="dot">
                  ·
                </span>
                <span className="time time-full">{createdAt}</span>
                <span className="time time-relative" suppressHydrationWarning>
                  {timeAgo(post.created_at)}
                </span>
                <span aria-hidden className="dot">
                  ·
                </span>
                <a
                  href={`https://explorer.e.cash/tx/${post.txid}`}
                  target="_blank"
                  rel="noreferrer"
                  className="onchain"
                >
                  on-chain
                </a>
                {!rootDeleted ? (
                  <span className="postactions">
                    {isOwnRoot ? (
                      <PostManageIcons
                        pinned={pinned}
                        pinBusy={pinBusy}
                        onPin={handlePinRoot}
                        deleting={deletingRoot}
                        onDelete={handleDeleteRoot}
                      />
                    ) : null}
                    <PostCopyLink txid={post.txid} />
                  </span>
                ) : null}
              </div>
              {rootDeleted ? (
                <p className="focusbody tombstone">This post was deleted.</p>
              ) : post.card_kind === 'handle_mint' ? (
                <MintCard post={post} />
              ) : (
                <>
                  {post.title ? (
                    <h1 className="focustitle">{translatedTitle ?? post.title}</h1>
                  ) : null}
                  {(() => {
                    // A YouTube link embeds a player on the focused post — a reply
                    // included — so strip its URL from the body when it does.
                    const ytId = youTubeIdForPost(post)
                    let focusText = displayTextFor(post.content, articleCard)
                    if (ytId) focusText = stripYouTubeLink(focusText)
                    if (xPostIdForPost(post)) focusText = stripXPostLink(focusText)
                    if (egiftHrefForPost(post)) focusText = stripEgiftLink(focusText)
                    if (articleCard) focusText = withoutArticleTitle(focusText, articleCard.title)
                    return translated || focusText ? (
                      <p className="focusbody">
                        <FeedBody text={translated ?? focusText} />
                      </p>
                    ) : null
                  })()}
                  <FeedImages hashes={imageHashesForPost(post)} />
                  {post.card_kind === 'poll' ? (
                    <PollCard post={post} optionOverrides={translatedOptions} />
                  ) : null}
                  {post.quoted_txid ? (
                    <QuotedEmbed post={post.quoted ?? null} onOpenThread={onOpenThread} />
                  ) : null}
                  {!post.quoted_txid && extractFeedPostTxid(post.content) ? (
                    <LinkedPostEmbed
                      linkedPost={post.linkedPost}
                      content={post.content}
                      onOpenThread={onOpenThread}
                    />
                  ) : null}
                  <ArticleCard card={articleCard} story sharedBy={post.displayIdentity} />
                  <ForumCard card={post.forumCard ?? null} content={post.content} />
                  <YouTubeEmbed id={youTubeIdForPost(post)} />
                  <XEmbed id={xPostIdForPost(post)} />
                  <EgiftEmbed href={egiftHrefForPost(post)} />
                </>
              )}
              <div className="actions">
                <button
                  type="button"
                  onClick={() => {
                    // Reply and quote are mutually exclusive — opening reply closes
                    // any open quote composer so only one box shows at a time (two
                    // stacked composers read as a confusing double-window). Clearing
                    // quote is a no-op when it's already closed.
                    setShowReply((s) => !s)
                    setShowQuote(false)
                    setReplyFocus(true) // an explicit tap puts the caret in the box
                  }}
                  className="replybtn"
                  aria-label="Reply"
                  title="Reply"
                >
                  <LineIcon name="comment" /> {replies.length > 0 ? replies.length : ''}
                </button>
                {!rootDeleted ? (
                  <EngagementBar
                    targetTxid={post.txid}
                    reactionCounts={post.reactionCounts ?? {}}
                    repostCount={post.repostCount ?? 0}
                    quoteCount={post.quoteCount ?? 0}
                    repostedByViewer={Boolean(post.repostedByViewer)}
                    reactedByViewer={Boolean(post.likedByViewer)}
                    isOwnPost={isOwnRoot}
                    onQuote={() => { setShowQuote((s) => !s); setShowReply(false) }}
                    canQuote={!forumSlug}
                    canRepost={!forumSlug}
                  />
                ) : null}
                {!rootDeleted &&
                post.card_kind !== 'handle_mint' &&
                (post.title || displayTextFor(post.content, articleCard)) ? (
                  <TranslateButton
                    kind="feed"
                    id={post.txid}
                    onTranslated={(d) => {
                      setTranslated(d.translated)
                      setTranslatedTitle(d.title ?? null)
                      setTranslatedOptions(Array.isArray(d.options) ? d.options : null)
                    }}
                    onShowOriginal={() => {
                      setTranslated(null)
                      setTranslatedTitle(null)
                      setTranslatedOptions(null)
                    }}
                  />
                ) : null}
                {/* Share a TOP-LEVEL forum post to the feed, mirroring an
                    article's "Share to feed": pre-fill the composer with the
                    post's title + its /feed/<txid> link (which renders as a
                    forum-post embed). Comments/replies don't get it — only the
                    post itself is shareable, like an article. */}
                {!rootDeleted && forumSlug && post.action !== FEED_ACTION.REPLY ? (
                  <button
                    type="button"
                    className="sharefeedbtn"
                    onClick={() => {
                      const url = `${window.location.origin}/feed/${post.txid}`
                      const text = `${post.title ?? ''}\n\n${url}`.trim()
                      window.location.href = `/?share=${encodeURIComponent(text)}`
                    }}
                    title="Share this forum post to the feed"
                  >
                    Share to feed
                  </button>
                ) : null}
                {!rootDeleted ? (
                  <ViewCount count={post.viewCount} />
                ) : null}
              </div>
              {showReply ? (
                <div className="inlinereply">
                  <ComposeBox
                    action="reply"
                    parentTxid={post.txid}
                    autoFocus={replyFocus}
                    compact
                    placeholder="Post your reply…"
                    allowOptimistic
                    onPosted={addReply}
                    onCancel={() => setShowReply(false)}
                  />
                </div>
              ) : null}
              {showQuote ? (
                <div className="inlinequote">
                  <ComposeBox
                    action="quote"
                    quotedTxid={post.txid}
                    quotedPost={post}
                    autoFocus
                    compact
                    allowOptimistic
                    onPosted={handleQuoted}
                    onCancel={() => setShowQuote(false)}
                  />
                </div>
              ) : null}
            </div>
          </article>
        </div>

        {/* Quotes of this post — the ❝ count on the post says it's been quoted;
            this is where you SEE those quotes. Loaded on demand when opened. Not
            shown for forum posts (they aren't quotable). */}
        {!forumSlug && !rootDeleted && (post.quoteCount ?? post.quote_count ?? 0) > 0 ? (
          <div className="quotes-section">
            <button
              type="button"
              className="quoteshead"
              onClick={() => void toggleQuotes()}
              aria-expanded={quotesOpen}
            >
              {(post.quoteCount ?? post.quote_count ?? 0).toLocaleString()}{' '}
              {(post.quoteCount ?? post.quote_count ?? 0) === 1 ? 'quote' : 'quotes'}
              <span aria-hidden className="quotes-caret">{quotesOpen ? ' ▲' : ' ▼'}</span>
            </button>
            {quotesOpen ? (
              quotesLoading && quotes === null ? (
                <p className="empty">Loading quotes…</p>
              ) : quotes && quotes.length > 0 ? (
                <ul className="panel posts">
                  {quotes.map((q) => (
                    <FeedPost
                      key={q.txid}
                      post={q}
                      viewerAccountId={viewerAccountId}
                      onDeleted={removeQuote}
                      onQuoted={handleQuoted}
                      onOpenThread={onOpenThread ?? undefined}
                    />
                  ))}
                </ul>
              ) : (
                <p className="empty">No quotes to show.</p>
              )
            ) : null}
          </div>
        ) : null}

        <h2 className="replieshead">
          {forumSlug
            ? `${replies.length} ${replies.length === 1 ? 'comment' : 'comments'}`
            : `${replies.length} ${replies.length === 1 ? 'reply' : 'replies'}`}
        </h2>

        {replies.length === 0 ? (
          // The open composer above IS the call to action — "No replies yet."
          // under it just restates the "0 replies" heading. Show it only when the
          // reader has closed the box.
          showReply ? null : (
            <p className="empty">{forumSlug ? 'No comments yet.' : 'No replies yet.'}</p>
          )
        ) : forumSlug ? (
          // Forum thread: the WHOLE descendant tree, rendered as nested comments
          // (Reddit-style) instead of one level of feed-post cards.
          <ForumComments
            replies={replies}
            rootTxid={post.txid}
            viewerAccountId={viewerAccountId}
            onReplyAdded={addReply}
            onDeleted={deleteComment}
          />
        ) : (
          <ul className="panel posts">
            {replies.map((reply) => (
              <FeedPost
                key={reply.txid}
                post={reply}
                viewerAccountId={viewerAccountId}
                onDeleted={removeReply}
                onQuoted={handleQuoted}
                onBlocked={removeReplyAuthor}
                onOpenThread={onOpenThread ?? undefined}
              />
            ))}
          </ul>
        )}
      {confirmDialogNode}
    </>
  )

  // Reading-pane hosting: the host (home feed center column) already provides
  // the .pow-feed scope, topbar and column — render just the thread.
  if (embedded) {
    return <div className="threadpane">{content}</div>
  }

  // Desktop shell: the shared-post page is a top entry point for new visitors,
  // so it wears the same shell as the home feed — a slim front page on
  // the left, the thread beside it, and the live activity rail on the right when
  // the top bar's pill has it open. Rails are in navigation mode (no inline panes
  // here), and their default breakpoints match the feed shell exactly. Below
  // 1100px the rails aren't grid items and this is the plain single column.
  return (
    <div className="pow-feed has-rail live-shell">
      <style>{FEED_CSS}</style>

      <FeedTopbar signedIn={viewerAccountId != null} isAuthor={isAuthor} liveRail />

      <div className="feed-cols">
        <aside className="feed-paper" aria-label="The front page — long-form writing">
          <ArticleRail closedMinWidth={DESKTOP_MIN} />
        </aside>
        <main className="wrap threadwrap">
          {/* A shared thread link is a top entry point for logged-out visitors
              (from X, etc.) — greet them with the same onboarding strip the home
              feed uses, ABOVE the post so the thread is still fully visible. The
              strip's own button opens the Get Started explainer on click; it
              disappears once they're signed in. */}
          {viewerAccountId == null ? <OnboardingStrip offer={faucetOffer} /> : null}
          {content}
        </main>
        <aside className="feed-rail" id="live-rail" aria-label="Live on-chain activity">
          <ActivityRail collapsible />
        </aside>
      </div>
    </div>
  )
}
