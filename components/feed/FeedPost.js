'use client'

import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import ComposeBox from '@/components/feed/ComposeBox'
import EngagementBar from '@/components/feed/EngagementBar'
import QuotedEmbed from '@/components/feed/QuotedEmbed'
import LinkedPostEmbed from '@/components/feed/LinkedPostEmbed'
import ArticleCard, { useArticleCard } from '@/components/feed/ArticleCard'
import ForumCard from '@/components/feed/ForumCard'
import MintCard from '@/components/feed/MintCard'
import PollCard from '@/components/feed/PollCard'
import FeedBody from '@/components/feed/FeedBody'
import PostMore from '@/components/feed/PostMore'
import TranslateButton from '@/components/TranslateButton'
import LineIcon from '@/components/LineIcon'
import ViewCount from '@/components/ViewCount'
import { usePostView } from '@/lib/viewTracker'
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
import { isForeignTo } from '@/lib/guessLang'
import { clampBody, extractFeedPostTxid, stripFeedPostLink } from '@/lib/contentLinks'
import { extractForumSlug, stripForumLink } from '@/lib/forumLinks'
import { youTubeIdForPost, stripYouTubeLink } from '@/lib/youtubeLinks'
import YouTubeEmbed from '@/components/feed/YouTubeEmbed'
import { xPostIdForPost, stripXPostLink } from '@/lib/xLinks'
import XEmbed from '@/components/feed/XEmbed'
import FeedImages from '@/components/feed/FeedImages'
import { imageHashesForPost, stripImageMarkers, labelImageMarkers } from '@/lib/feedImages'
import { egiftHrefForPost, labelEgiftLinks, stripEgiftLink } from '@/lib/egiftLinks'
import EgiftEmbed from '@/components/feed/EgiftEmbed'
import { FEED_ACTION } from '@/lib/feedProtocol'
import { markSeen } from '@/lib/feedSeenStore'
import { useConfirmDialog } from '@/components/ConfirmDialog'
import Avatar from '@/components/Avatar'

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

function truncateAddress(addr) {
  const t = String(addr ?? '').trim()
  if (t.length <= 16) return t
  return `${t.slice(0, 10)}…${t.slice(-4)}`
}

// Long posts are clamped in the feed so one wall of text can't dominate the
// column. Clamp when the body runs past this many characters; the full text is
// always one tap away via "Show more" (or by opening the thread).
const FEED_CLAMP_CHARS = 280

// Context previews are held well under the body clamp on purpose: the post the
// reader came for has to stay the loudest thing in the row. The parent of a
// reply and the reply hanging under a post get a taste, not a copy.
const PARENT_CLAMP_CHARS = 140
const TOP_REPLY_CLAMP_CHARS = 200

// A line or two with nothing attached is set larger, so a good question stands out.
const SHORT_POST_CHARS = 90

/**
 * One feed post. The byline uses the poster's live identity (displayIdentity,
 * resolved from the account's current handle at load time; falls back to the
 * frozen author_identity for optimistic posts): "@handle" links to the profile;
 * a raw address is shown as truncated monospace text.
 */
function Byline({ identity, color, avatar = null, avatarSize = 34, isAi = false }) {
  const id = typeof identity === 'string' ? identity.trim() : ''
  // AI-operated account (authors.is_ai) -> disclose right in the byline row.
  const aiBadge = isAi ? (
    <span className="aibadge" title="AI-operated account">
      [AI]
    </span>
  ) : null
  if (id.startsWith('@')) {
    const handle = id.slice(1)
    // A custom handle color (one of the theme swatches) overrides the default
    // neon byline; absent color keeps the CSS default.
    return (
      <>
        <Link href={`/@${handle}`} className="byline" style={color ? { '--hc': color } : undefined}>
          <Avatar picture={avatar} handle={handle} size={avatarSize} tile />
          {handle}
        </Link>
        {aiBadge}
      </>
    )
  }
  // A raw address is a real profile too (/@<address> resolves to the account),
  // so link it like a handle. Strip the ecash: prefix for the pretty URL — the
  // resolver re-adds it.
  return (
    <>
      <Link href={`/@${id.replace(/^ecash:/i, '')}`} className="addr" title={id}>
        <Avatar size={avatarSize} tile />
        {truncateAddress(id)}
      </Link>
      {aiBadge}
    </>
  )
}

/**
 * Overflow "+" menu on someone else's post: the single home for the two
 * relationship actions — Follow/Unfollow and Block. Both are session-authorized
 * and optimistic. Follow flips in place; Block confirms, then calls onBlocked so
 * the feed drops the account's posts immediately. Only rendered for a signed-in
 * viewer on another account's live post (unblocking is done from the profile).
 */
function PostMenu({ authorAccountId, authorLabel, initialFollowing, onBlocked }) {
  const [open, setOpen] = useState(false)
  const [following, setFollowing] = useState(Boolean(initialFollowing))
  const [busyFollow, setBusyFollow] = useState(false)
  const [busyBlock, setBusyBlock] = useState(false)
  const rootRef = useRef(null)
  const [confirmDialog, confirmDialogNode] = useConfirmDialog()

  useEffect(() => {
    if (!open) return
    const onDocClick = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false)
    }
    document.addEventListener('mousedown', onDocClick)
    return () => document.removeEventListener('mousedown', onDocClick)
  }, [open])

  // The feed renders viewer-neutral posts from cache, then patches
  // followedByViewer in via /api/feed/viewer-state AFTER mount — so seeding
  // `following` from useState alone would freeze it at the mount-time value
  // (usually false) and keep showing a +. Re-sync when the prop actually flips.
  // Safe against optimistic toggles: the feed doesn't refetch viewer-state on a
  // follow, so initialFollowing doesn't change under an in-flight toggle.
  useEffect(() => {
    setFollowing(Boolean(initialFollowing))
  }, [initialFollowing])

  const toggleFollow = useCallback(async () => {
    if (busyFollow) return
    const next = !following
    setBusyFollow(true)
    setFollowing(next) // optimistic
    try {
      const res = await fetch('/api/feed/follow', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ followeeAccountId: authorAccountId }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.ok) {
        setFollowing(!next) // revert
      } else if (typeof data.following === 'boolean') {
        setFollowing(data.following)
      }
    } catch {
      setFollowing(!next) // revert
    } finally {
      setBusyFollow(false)
    }
  }, [busyFollow, following, authorAccountId])

  const block = useCallback(async () => {
    if (busyBlock) return
    const who = authorLabel ? ` ${authorLabel}` : ''
    if (
      !(await confirmDialog(`Block${who}? You won't see each other's posts, and they can't reply to you.`, {
        confirmLabel: 'Block',
      }))
    ) {
      return
    }
    setBusyBlock(true)
    try {
      const res = await fetch('/api/feed/block', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ blockedAccountId: authorAccountId }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.ok) throw new Error(data.error || 'Failed to block')
      setOpen(false)
      // Tell any live surface that renders a viewer-neutral, cached payload it
      // can't filter server-side (the ActivityRail firehose) to hide this account
      // immediately, without waiting for a navigation.
      window.dispatchEvent(
        new CustomEvent('pow:block-changed', { detail: { accountId: authorAccountId, blocked: true } }),
      )
      onBlocked?.(authorAccountId)
    } catch (e) {
      window.alert(e?.message || 'Failed to block')
      setBusyBlock(false)
    }
  }, [busyBlock, authorAccountId, authorLabel, onBlocked, confirmDialog])

  // Already following: show nothing at all. The feed isn't where you manage a
  // follow — no re-follow prompt, and unfollowing is a profile action.
  if (following) return null

  // Not following: the + opens the follow / block menu.
  return (
    <span className="postmenu" ref={rootRef}>
      <button
        type="button"
        className="menubtn"
        onClick={() => setOpen((s) => !s)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Follow or block"
      >
        +
      </button>
      {open ? (
        <div className="menupop" role="menu">
          <button
            type="button"
            role="menuitem"
            className="menuitem"
            onClick={toggleFollow}
            disabled={busyFollow}
          >
            {busyFollow ? '…' : 'Follow'}
          </button>
          <button
            type="button"
            role="menuitem"
            className="menuitem danger"
            onClick={block}
            disabled={busyBlock}
          >
            {busyBlock ? 'Blocking…' : 'Block'}
          </button>
        </div>
      ) : null}
      {confirmDialogNode}
    </span>
  )
}

export default function FeedPost({ post, onReplied, onQuoted, viewerAccountId = null, onDeleted, onBlocked, mintVariant = 'full', onOpenThread = null, markSeenOnView = false }) {
  const router = useRouter()
  // For You only: mark this post SEEN once it scrolls into view, so a return
  // visit floats unseen posts above it (lib/feedSeenStore). Best-effort.
  const seenElRef = useRef(null)
  useEffect(() => {
    if (!markSeenOnView || !post?.txid || post.deleted) return undefined
    const el = seenElRef.current
    if (!el || typeof IntersectionObserver === 'undefined') return undefined
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          markSeen(post.txid)
          io.disconnect()
        }
      },
      // Any meaningful sliver counts as "seen" — a tall post never reaches a high
      // threshold in a short viewport, so a small margin is what actually fires.
      { threshold: 0.01 },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [markSeenOnView, post?.txid, post?.deleted])
  const [translated, setTranslated] = useState(null)
  // Poll option labels from a translation ([{id,text}]); null = show originals.
  const [translatedOptions, setTranslatedOptions] = useState(null)
  const [showReply, setShowReply] = useState(false)
  const [showQuote, setShowQuote] = useState(false)
  const [replyCount, setReplyCount] = useState(post.replyCount ?? 0)
  const [quoteCount, setQuoteCount] = useState(post.quoteCount ?? 0)
  const [deleting, setDeleting] = useState(false)
  const [expanded, setExpanded] = useState(false)
  // Replies the viewer just posted, shown nested right here so they stay on the
  // feed instead of being navigated to the thread page.
  const [newReplies, setNewReplies] = useState([])
  const [confirmDialog, confirmDialogNode] = useConfirmDialog()

  const body = typeof post.content === 'string' ? post.content : ''
  // A YouTube link embeds a player on posts, quotes, top-level forum posts, AND
  // replies (each pays the +1000 XEC surcharge, priceFeedPost). Article comments
  // are a separate surface and don't reach here.
  const ytId = youTubeIdForPost(post)
  // Same rule for an X post link: it embeds as a card (+1000 XEC, priceFeedPost).
  const xId = xPostIdForPost(post)
  // A gift link shows as a card with its preview picture (no surcharge).
  const giftHref = egiftHrefForPost(post)
  // Uploaded pictures ([image:<hash>] markers) show as a grid under the text.
  const imageHashes = imageHashesForPost(post)
  // On-site links render as an embed/card that IS the link, so strip the raw URL
  // from the displayed text (an article link → ArticleCard; a feed-post link →
  // QuotedEmbed). Keep `body` intact for the card's slug/txid detection.
  const articleCard = useArticleCard(post.articleCard ?? null, post.deleted ? '' : body)
  let displayBody = articleTextWithoutLink(body, articleCard)
  displayBody = extractFeedPostTxid(displayBody) ? stripFeedPostLink(displayBody) : displayBody
  displayBody = extractForumSlug(displayBody) ? stripForumLink(displayBody) : displayBody
  displayBody = ytId ? stripYouTubeLink(displayBody) : displayBody
  displayBody = xId ? stripXPostLink(displayBody) : displayBody
  displayBody = giftHref ? stripEgiftLink(displayBody) : displayBody
  displayBody = stripImageMarkers(displayBody)
  // The story below carries the title, so the text keeps only what they added.
  if (articleCard) displayBody = withoutArticleTitle(displayBody, articleCard.title)
  const clampedBody = clampBody(displayBody, FEED_CLAMP_CHARS)
  const isLong = clampedBody !== displayBody
  const shownBody = expanded ? displayBody : clampedBody

  const isOwn =
    !post.deleted &&
    !!viewerAccountId &&
    post.author_account_id === viewerAccountId

  usePostView(seenElRef, post.txid, !post.deleted && !isOwn)

  // The overflow menu (Follow + Block) shows only to a signed-in viewer looking
  // at someone else's live post.
  const canManageAuthor =
    !post.deleted && !!viewerAccountId && !isOwn && !!post.author_account_id

  const authorLabel = (() => {
    const id = String(post.displayIdentity ?? post.author_identity ?? '').trim()
    return id.startsWith('@') ? id : ''
  })()

  // Dedup by txid: a pocket-optimistic reply/quote shows the instant it broadcasts,
  // and its background confirm won't call back — but guarding by txid keeps the
  // count and list correct even if a handler ever fires twice.
  const seenReplyRef = useRef(new Set())
  const seenQuoteRef = useRef(new Set())

  const addReply = (reply) => {
    if (reply?.txid) {
      if (seenReplyRef.current.has(reply.txid)) return
      seenReplyRef.current.add(reply.txid)
      setNewReplies((prev) => [...prev, reply])
    }
    setReplyCount((c) => c + 1)
  }
  const handleReplied = (reply) => {
    setShowReply(false)
    addReply(reply)
    onReplied?.(reply)
  }

  const removeNewReply = (txid) => {
    seenReplyRef.current.delete(txid)
    setNewReplies((prev) => prev.filter((r) => r.txid !== txid))
    setReplyCount((c) => Math.max(0, c - 1))
  }

  const addQuote = (quote) => {
    if (quote?.txid) {
      if (seenQuoteRef.current.has(quote.txid)) return
      seenQuoteRef.current.add(quote.txid)
    }
    setQuoteCount((c) => c + 1)
    onQuoted?.(quote)
  }
  const handleQuoted = (quote) => {
    setShowQuote(false)
    addQuote(quote)
  }

  const handleDelete = async () => {
    if (deleting) return
    if (
      !(await confirmDialog('Delete this post? The on-chain record stays, but it will be removed from the feed.', {
        confirmLabel: 'Delete',
      }))
    ) {
      return
    }
    setDeleting(true)
    try {
      const res = await fetch(`/api/feed/${post.txid}`, { method: 'DELETE' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Failed to delete')
      onDeleted?.(post.txid)
    } catch (e) {
      window.alert(e?.message || 'Failed to delete')
      setDeleting(false)
    }
  }

  // Pin / unpin this post to the top of YOUR profile (one pin per account). The
  // server enforces ownership; a refresh re-fetches the profile with the new
  // order. `post.isPinned` is set only on the profile's pinned row, so it reads
  // "Unpin" there and "Pin" on every other own post.
  const [pinBusy, setPinBusy] = useState(false)
  // Pin state comes from the shared store (the viewer's ONE pinned txid), so the
  // button is correct wherever this post appears — feed, profile, thread — and
  // survives a refresh (`post.isPinned` alone was only set on the profile row, so
  // the feed showed "Pin" for a pinned post and flipped back on reload). Seed from
  // a server-provided isPinned for no flash on the profile, then /api/me hydrates.
  const [myPinned, setMyPinned] = useState(
    () => getMyPinnedTxid() ?? (isOwn && post.isPinned ? post.txid : null),
  )
  useEffect(() => {
    if (isOwn && post.isPinned) seedMyPinnedTxid(post.txid)
    void hydratePinned()
    return subscribePinned(setMyPinned)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const pinned = isOwn && !!post.txid && myPinned === post.txid
  // The visible "Pinned" tag shows on a profile's pinned post to EVERYONE — the
  // server sets post.isPinned on that row (viewer-neutral). The OWNER instead
  // follows their live optimistic pin state (`pinned`) so a pin/unpin updates
  // without a refetch, rather than the stale server flag. (The Pin/Unpin BUTTON
  // stays owner-only via `pinned`.)
  const showPinnedTag = isOwn ? pinned : !!post.isPinned
  const handlePin = async () => {
    if (pinBusy) return
    const next = !pinned
    const prev = getMyPinnedTxid()
    setPinBusy(true)
    setMyPinnedTxid(next ? post.txid : null) // optimistic + global (enforces one pin)
    try {
      const res = await fetch('/api/feed/pin', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(next ? { txid: post.txid, pinned: true } : { pinned: false }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Failed to update pin')
    } catch (e) {
      setMyPinnedTxid(prev) // revert to the prior pin on failure
      window.alert(e?.message || 'Could not update pin')
    } finally {
      setPinBusy(false)
    }
  }

  // Clicking anywhere on the post opens its thread, except on nested
  // interactive elements (the byline/timestamp links, the reply button, or the
  // inline reply composer).
  const openThread = (e) => {
    if (e.target.closest('a, button, input, textarea, .inlinereply, .inlinequote, .quoted, .engage, .postmenu')) {
      return
    }
    // A drag-select (including in a reply/quote compose field) ends in a click —
    // don't treat that as a tap-to-open, or the composer unmounts and the draft
    // is lost. wasDrag catches the cross-element / textarea case; isSelectingWithin
    // catches a static selection inside this card.
    if (wasDrag(e) || isSelectingWithin(e.currentTarget)) return
    // Stop here so a click on a nested reply opens ITS thread, not the ancestor's.
    e.stopPropagation()
    // Host pages with a center reading pane (the home feed) open the thread
    // in place; everywhere else navigates to the thread page as before.
    if (onOpenThread) {
      onOpenThread(post.txid)
      return
    }
    router.push(`/feed/${post.txid}`)
  }

  // In timelines that surface replies (Following feed, profile Replies tab), the
  // server attaches `post.parent` — a shallow preview of the post being replied
  // to — so we can show a "Replying to @X" context line that jumps to the thread.
  const parentId = post.parent
    ? String(post.parent.displayIdentity ?? post.parent.author_identity ?? '').trim()
    : ''
  const parentIsHandle = parentId.startsWith('@')
  // The parent's own words, stripped of link-only text the same way a post body
  // is (a bare on-site URL renders as a card, never as raw text) and clamped —
  // this is context for the reply, not a second post.
  const parentPreviewText = (() => {
    if (!post.parent || post.parent.deleted) return ''
    const raw = typeof post.parent.content === 'string' ? post.parent.content : ''
    let t = articleTextWithoutLink(raw)
    t = extractFeedPostTxid(t) ? stripFeedPostLink(t) : t
    t = extractForumSlug(t) ? stripForumLink(t) : t
    t = labelImageMarkers(labelEgiftLinks(t)).trim()
    return t.length > PARENT_CLAMP_CHARS ? `${t.slice(0, PARENT_CLAMP_CHARS).trimEnd()}…` : t
  })()

  // "Reposted by @X" context: the Following feed resurfaces a post at the moment
  // one of your followees reposted it (post.repostedBy). Show who did, linking to
  // their profile when it's a handle.
  const repostedBy = post.repostedBy ?? null
  const reposterId =
    typeof repostedBy?.identity === 'string' ? repostedBy.identity.trim() : ''
  const reposterIsHandle = reposterId.startsWith('@')

  // A handle-mint card replaces the text body/embeds with the NFT card render —
  // except in timelines (mintVariant="compact"), where announcements ride as
  // quiet one-line text rows: the art lives on the profile gallery, the thread
  // page, and quote embeds. The row is still a real post (reply/quote/like all
  // work), so the buyer's "that's me!" quote flow is untouched.
  const isMintCard = post.card_kind === 'handle_mint' && !post.deleted
  const compactMint = isMintCard && mintVariant === 'compact'
  // A poll's question is the normal post body; the options/results card renders
  // right beneath it (see below). Polls have no compact variant.
  const isPoll = post.card_kind === 'poll' && !post.deleted

  // The best reply, hung under a post that has one (For You only — timelines
  // that carry reply rows of their own don't send it). Suppressed once the
  // viewer's own replies are showing inline, so the same conversation isn't
  // previewed and listed at the same time.
  const topReply = !post.deleted && newReplies.length === 0 ? (post.topReply ?? null) : null
  const topReplyText = (() => {
    if (!topReply) return ''
    const raw = typeof topReply.content === 'string' ? topReply.content : ''
    let t = articleTextWithoutLink(raw)
    t = extractFeedPostTxid(t) ? stripFeedPostLink(t) : t
    t = extractForumSlug(t) ? stripForumLink(t) : t
    t = labelImageMarkers(labelEgiftLinks(t)).trim()
    return t.length > TOP_REPLY_CLAMP_CHARS ? `${t.slice(0, TOP_REPLY_CLAMP_CHARS).trimEnd()}…` : t
  })()

  const isShort =
    !compactMint && !isPoll && !post.parent && !post.quoted_txid && !post.deleted && !articleCard && !post.forumCard &&
    !post.linkedPost && !ytId && !xId && !giftHref && imageHashes.length === 0 &&
    displayBody.length <= SHORT_POST_CHARS && displayBody.split('\n').length <= 2

  // Translate sits in the ⋯ menu, and in the row too when the post is clearly in a
  // language the reader's browser isn't set to. Worked out after mount: the server
  // doesn't know the reader's languages.
  const [foreign, setForeign] = useState(false)
  const [translateSignal, setTranslateSignal] = useState(0)
  useEffect(() => {
    setForeign(isForeignTo(body, navigator.languages ?? [navigator.language]))
  }, [body])

  return (
    <li ref={seenElRef} className={`post${compactMint ? ' mintline' : ''}`} onClick={openThread} style={{ cursor: 'pointer' }}>
      {showPinnedTag ? (
        <div className="pinnedtag"><span aria-hidden>📌</span> Pinned</div>
      ) : null}
      {repostedBy ? (
        <div className="repostedby">
          <span aria-hidden className="reposticon"><LineIcon name="repost" /></span> Reposted by{' '}
          {reposterIsHandle ? (
            <Link
              href={`/${reposterId}`}
              className="repostedby-who"
              style={repostedBy.color ? { '--hc': repostedBy.color } : undefined}
            >
              {reposterId}
            </Link>
          ) : (
            <Link
              href={`/@${reposterId.replace(/^ecash:/i, '')}`}
              className="repostedby-who"
            >
              {truncateAddress(reposterId)}
            </Link>
          )}
        </div>
      ) : null}

      {/* A reply shown in a timeline (Following) carries the post it answers.
          The name alone isn't enough — "exactly this, and it's why the 6%
          matters" means nothing without what it's replying to — so the parent's
          own words come with it, clamped to a couple of lines. */}
      {post.parent ? (
        <Link href={`/feed/${post.parent.txid}`} className="replyingto">
          <span className="replyingto-head">
            <span aria-hidden className="replyarrow">↳</span> Replying to{' '}
            <span
              className="replyingto-who"
              style={parentIsHandle && post.parent.displayColor ? { '--hc': post.parent.displayColor } : undefined}
            >
              {post.parent.deleted
                ? 'a deleted post'
                : parentIsHandle
                  ? parentId
                  : truncateAddress(parentId)}
            </span>
          </span>
          {parentPreviewText ? (
            <span className="replyingto-body">{parentPreviewText}</span>
          ) : null}
        </Link>
      ) : null}

      <div className="postmeta">
        <Byline
          identity={post.displayIdentity ?? post.author_identity}
          color={post.displayColor}
          avatar={post.displayAvatar}
          isAi={Boolean(post.displayIsAi)}
        />
        {canManageAuthor ? (
          <PostMenu
            authorAccountId={post.author_account_id}
            authorLabel={authorLabel}
            initialFollowing={Boolean(post.followedByViewer)}
            onBlocked={onBlocked}
          />
        ) : null}
        <span aria-hidden className="dot">
          ·
        </span>
        {/* Relative time is Date.now()-based, so SSR and the (slightly later)
            client hydration can disagree near a boundary ("59m" -> "1h"). That
            mismatch was throwing a hydration error and forcing a full client
            re-render (which also surfaced the head <script> warning). Timestamps
            are exactly what suppressHydrationWarning is for. */}
        <Link href={`/feed/${post.txid}`} className="time" suppressHydrationWarning>
          {timeAgo(post.created_at)}
        </Link>
        <span className="postactions">
          <PostMore
            txid={post.txid}
            deleted={Boolean(post.deleted)}
            onTranslate={!post.deleted && body ? () => setTranslateSignal((n) => n + 1) : null}
            own={isOwn ? { pinned, pinBusy, onPin: handlePin, deleting, onDelete: handleDelete } : null}
          />
        </span>
      </div>

      {isMintCard && !compactMint ? (
        <MintCard post={post} />
      ) : (
        <>
          {shownBody || translated ? (
            <p className={`body${isShort ? ' body-short' : ''}`}>
              <FeedBody text={translated ?? shownBody} />
              {isLong && !translated ? (
                <button
                  type="button"
                  className="showmore"
                  onClick={() => setExpanded((s) => !s)}
                >
                  {expanded ? 'Show less' : 'Show more'}
                </button>
              ) : null}
            </p>
          ) : null}

          <FeedImages hashes={imageHashes} />

          {isPoll ? <PollCard post={post} optionOverrides={translatedOptions} /> : null}

          {post.quoted_txid ? (
            <QuotedEmbed post={post.quoted ?? null} onOpenThread={onOpenThread ?? undefined} />
          ) : null}

          {/* A pasted on-site feed-post link (not a native quote) renders the target
              as a quoted embed below — "as if you'd quoted it". Server posts carry a
              resolved post.linkedPost; a just-posted one hydrates from the txid. */}
          {!post.deleted && !post.quoted_txid && extractFeedPostTxid(body) ? (
            <LinkedPostEmbed
              linkedPost={post.linkedPost}
              content={body}
              onOpenThread={onOpenThread ?? undefined}
            />
          ) : null}

          {!post.deleted ? (
            <ArticleCard card={articleCard} story sharedBy={post.displayIdentity} />
          ) : null}

          {!post.deleted ? (
            <ForumCard card={post.forumCard ?? null} content={body} />
          ) : null}

          {!post.deleted && ytId ? <YouTubeEmbed id={ytId} /> : null}
          {!post.deleted && xId ? <XEmbed id={xId} /> : null}
          <EgiftEmbed href={giftHref} />
        </>
      )}

      {/* Conversation teaser: For You carries no reply rows, so a replied-to post
          brings its best reply along (highest-paid, by someone other than the
          author — see attachTopReply), and says how many more there are. */}
      {topReply && topReplyText ? (
        <div className="toprep">
          <Byline
            identity={topReply.displayIdentity ?? topReply.author_identity}
            color={topReply.displayColor}
            avatar={topReply.displayAvatar}
            avatarSize={24}
            isAi={Boolean(topReply.displayIsAi)}
          />
          <span className="toprep-body">{topReplyText}</span>
          {replyCount > 1 ? (
            <Link
              href={`/feed/${post.txid}`}
              className="toprep-all"
              onClick={(e) => {
                if (!onOpenThread || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
                e.preventDefault()
                onOpenThread(post.txid)
              }}
            >
              See all {replyCount} replies
            </Link>
          ) : null}
        </div>
      ) : null}

      <div className="actions">
        <button
          type="button"
          // Reply and quote are mutually exclusive — opening one closes the other
          // so only a single composer is ever open under a post. Two inline boxes
          // stacked (a reply composer above a quote composer) read as one
          // confusing double-window. Clearing the other is a no-op when it's
          // already closed, so it's safe to do unconditionally.
          onClick={() => { setShowReply((s) => !s); setShowQuote(false) }}
          className="replybtn"
          aria-label="Reply"
          title="Reply"
        >
          <LineIcon name="comment" /> {replyCount > 0 ? replyCount : ''}
        </button>
        {!post.deleted ? (
          <EngagementBar
            targetTxid={post.txid}
            reactionCounts={post.reactionCounts ?? {}}
            repostCount={post.repostCount ?? 0}
            quoteCount={quoteCount}
            repostedByViewer={Boolean(post.repostedByViewer)}
            // Emoji reactions are LIKE-action events, so likedByViewer (from the
            // viewer-state overlay) == "you've reacted" — fills the trigger, cross-device.
            reactedByViewer={Boolean(post.likedByViewer)}
            isOwnPost={isOwn}
            onQuote={() => { setShowQuote((s) => !s); setShowReply(false) }}
          />
        ) : null}
        {!post.deleted && body ? (
          <TranslateButton
            kind="feed"
            id={post.txid}
            quiet={!foreign}
            openSignal={translateSignal}
            onTranslated={(d) => {
              setTranslated(d.translated)
              setTranslatedOptions(Array.isArray(d.options) ? d.options : null)
            }}
            onShowOriginal={() => {
              setTranslated(null)
              setTranslatedOptions(null)
            }}
          />
        ) : null}
        {!post.deleted ? (
          <ViewCount count={post.viewCount} />
        ) : null}
      </div>

      {showReply ? (
        <div className="inlinereply">
          <ComposeBox
            action="reply"
            parentTxid={post.txid}
            autoFocus
            compact
            allowOptimistic
            onPosted={handleReplied}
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

      {newReplies.length > 0 ? (
        <ul className="postreplies">
          {newReplies.map((reply) => (
            <FeedPost
              key={reply.txid}
              post={reply}
              viewerAccountId={viewerAccountId}
              onReplied={onReplied}
              onQuoted={onQuoted}
              onDeleted={removeNewReply}
              onBlocked={onBlocked}
            />
          ))}
        </ul>
      ) : null}
      {confirmDialogNode}
    </li>
  )
}

/**
 * ONE digest row summarizing the mints in a page's time span (see
 * buildMintEntries in lib/getFeed.js): names a few handles, then collapses the
 * rest into "and N others" — "@X, @Y, @Z and 61 others minted handles". The
 * named handles are a subset of the count, so a named handle is never also in
 * "others"; and page spans are disjoint, so each mint appears in exactly one
 * digest — no double-counting.
 */
export function MintDigestRow({ digest }) {
  const named = (digest?.named ?? []).filter((h) => h?.handle)
  const others = Math.max(0, Number(digest?.others) || 0)
  const total = named.length + others
  if (total === 0) return null

  // Every mint is minted BY the platform's official account, so the digest is
  // attributed to @proofofwriting (clickable → its profile). The minted handles
  // remain their own links. Reads "@proofofwriting minted @a, @b and N others".
  return (
    <li className="post mintdigest">
      <span aria-hidden className="mintdigest-icon">🖊️</span>
      <span className="mintdigest-text">
        <Link href="/@proofofwriting" className="mintdigest-actor">
          @proofofwriting
        </Link>{' '}
        minted{' '}
        {named.length > 0 ? (
          <>
            {named.map((h, i) => (
              <Fragment key={h.txid ?? h.handle}>
                {i > 0 ? (others === 0 && i === named.length - 1 ? ' and ' : ', ') : ''}
                <Link href={`/@${h.handle}`} className="mention">
                  @{h.handle}
                </Link>
              </Fragment>
            ))}
            {others > 0 ? (
              <span className="mintdigest-more">
                {' and '}
                {others.toLocaleString('en-US')} other{others === 1 ? '' : 's'}
              </span>
            ) : null}
          </>
        ) : (
          <span className="mintdigest-more">
            {others.toLocaleString('en-US')} handle{others === 1 ? '' : 's'}
          </span>
        )}
      </span>
      <span aria-hidden className="dot">
        ·
      </span>
      <span className="time" suppressHydrationWarning>{timeAgo(digest?.created_at)}</span>
    </li>
  )
}
