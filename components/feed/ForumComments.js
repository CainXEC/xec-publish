'use client'

import LineIcon from '@/components/LineIcon'
import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import FeedBody from '@/components/feed/FeedBody'
import ComposeBox from '@/components/feed/ComposeBox'
import EngagementBar from '@/components/feed/EngagementBar'
import PostCopyLink from '@/components/feed/PostCopyLink'
import TranslateButton from '@/components/TranslateButton'
import YouTubeEmbed from '@/components/feed/YouTubeEmbed'
import { youTubeIdForPost, stripYouTubeLink } from '@/lib/youtubeLinks'
import XEmbed from '@/components/feed/XEmbed'
import FeedImages from '@/components/feed/FeedImages'
import { imageHashesForPost, stripImageMarkers } from '@/lib/feedImages'
import { xPostIdForPost, stripXPostLink } from '@/lib/xLinks'
import EgiftEmbed from '@/components/feed/EgiftEmbed'
import { egiftHrefForPost, stripEgiftLink } from '@/lib/egiftLinks'
import Avatar from '@/components/Avatar'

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
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
}

function CommentByline({ identity, color, avatar }) {
  const id = typeof identity === 'string' ? identity.trim() : ''
  if (id.startsWith('@')) {
    return (
      <Link href={`/@${id.slice(1)}`} className="byline" style={color ? { '--hc': color } : undefined}>
        <Avatar picture={avatar} handle={id} tile size={28} gap={8} />
        {id.slice(1)}
      </Link>
    )
  }
  return (
    <Link href={`/@${id.replace(/^ecash:/i, '')}`} className="addr" title={id}>
      <Avatar tile size={28} gap={8} />
      {truncateAddress(id)}
    </Link>
  )
}

/**
 * One comment in a forum thread's nested tree: byline · time, the full body (no
 * clamp), a compact action row (Reply + reactions), an inline reply composer, and
 * — recursively — its own child comments, indented. Reddit-style: the whole
 * discussion is visible at once, not drilled into like feed replies.
 */
function CommentNode({ comment, childrenByParent, viewerAccountId, onReplyAdded, onDeleted, depth, jumpTxid }) {
  const [showReply, setShowReply] = useState(false)
  const [translated, setTranslated] = useState(null)
  const kids = childrenByParent.get(comment.txid) ?? []
  const isOwn = !!viewerAccountId && comment.author_account_id === viewerAccountId
  // A YouTube link in a comment embeds a player (each comment pays the same
  // +1000 XEC surcharge as any reply); the raw URL is stripped from the text.
  const ytId = youTubeIdForPost(comment)
  const rawBody = typeof comment.content === 'string' ? comment.content : ''
  // Same for an X post link → an embedded post card.
  const xId = xPostIdForPost(comment)
  let shownBody = ytId ? stripYouTubeLink(rawBody) : rawBody
  if (xId) shownBody = stripXPostLink(shownBody)
  const giftHref = egiftHrefForPost(comment)
  if (giftHref) shownBody = stripEgiftLink(shownBody)
  shownBody = stripImageMarkers(shownBody)

  return (
    <div
      id={`post-${comment.txid}`}
      className={`fcomment${depth > 0 ? ' nested' : ''}${jumpTxid === comment.txid ? ' pow-jump' : ''}`}
    >
      <div className="fcomment-main">
        <div className="fcomment-meta">
          <CommentByline
            identity={comment.displayIdentity ?? comment.author_identity}
            color={comment.displayColor}
            avatar={comment.displayAvatar}
          />
          <span aria-hidden className="dot">·</span>
          <Link href={`/feed/${comment.txid}`} className="time" suppressHydrationWarning>
            {timeAgo(comment.created_at)}
          </Link>
          <span aria-hidden className="dot">·</span>
          <a
            href={`https://explorer.e.cash/tx/${comment.txid}`}
            target="_blank"
            rel="noreferrer"
            className="onchain"
          >
            on-chain
          </a>
          {/* Push the copy-link to the far right of the meta row, matching a feed
              post (FeedPost.js) — the shared .postactions cluster owns the
              margin-left:auto. Without it the button sat immediately after
              "on-chain" on the left. */}
          <span className="postactions">
            <PostCopyLink txid={comment.txid} />
          </span>
        </div>

        {comment.deleted ? (
          <p className="fcomment-body tombstone">This comment was deleted.</p>
        ) : (
          <>
            {translated || shownBody ? (
              <p className="fcomment-body">
                <FeedBody text={translated ?? shownBody} />
              </p>
            ) : null}
            <FeedImages hashes={imageHashesForPost(comment)} />
            <YouTubeEmbed id={ytId} />
            <XEmbed id={xId} />
            <EgiftEmbed href={giftHref} />
          </>
        )}

        {!comment.deleted ? (
          <div className="actions">
            <button
              type="button"
              className="replybtn"
              onClick={() => setShowReply((s) => !s)}
              aria-label="Reply"
              title="Reply"
            >
              <LineIcon name="comment" /> Reply
            </button>
            <EngagementBar
              targetTxid={comment.txid}
              reactionCounts={comment.reactionCounts ?? {}}
              repostCount={comment.repostCount ?? 0}
              repostedByViewer={Boolean(comment.repostedByViewer)}
              canQuote={false}
              canRepost={false}
              isOwnPost={isOwn}
            />
            <TranslateButton
              kind="feed"
              id={comment.txid}
              onTranslated={(d) => setTranslated(d.translated)}
              onShowOriginal={() => setTranslated(null)}
            />
            {isOwn ? (
              <button
                type="button"
                className="delbtn"
                onClick={() => onDeleted(comment.txid)}
              >
                Delete
              </button>
            ) : null}
          </div>
        ) : null}

        {showReply ? (
          <div className="fcomment-reply">
            <ComposeBox
              action="reply"
              parentTxid={comment.txid}
              autoFocus
              compact
              placeholder="Add a comment…"
              allowOptimistic
              onPosted={(reply) => {
                setShowReply(false)
                onReplyAdded(reply)
              }}
              onCancel={() => setShowReply(false)}
            />
          </div>
        ) : null}
      </div>

      {kids.length > 0 ? (
        <div className="fcomment-children">
          {kids.map((child) => (
            <CommentNode
              key={child.txid}
              comment={child}
              childrenByParent={childrenByParent}
              viewerAccountId={viewerAccountId}
              onReplyAdded={onReplyAdded}
              onDeleted={onDeleted}
              depth={depth + 1}
              jumpTxid={jumpTxid}
            />
          ))}
        </div>
      ) : null}
    </div>
  )
}

/**
 * The nested comment tree for a forum post. `replies` is the FLAT list of every
 * descendant (getFeedThread deep); we group by parent_txid and render the tree
 * rooted at `rootTxid`. A comment whose parent isn't in the set (its parent was
 * deleted/withheld) is promoted to a top-level comment so it isn't lost.
 */
export default function ForumComments({ replies, rootTxid, viewerAccountId, onReplyAdded, onDeleted }) {
  // A forum-reply notification always opens the thread's ROOT (see
  // forumRootTxid), landing on #post-<the reply's own txid> — jump straight to
  // it and briefly highlight it once the tree is in, instead of leaving the
  // reader to hunt for it through a nested Reddit-style thread.
  const [jumpTxid, setJumpTxid] = useState(null)
  useEffect(() => {
    const hash = window.location.hash
    if (!hash.startsWith('#post-')) return
    const txid = hash.slice('#post-'.length)
    const el = document.getElementById(hash.slice(1))
    if (!el) return
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    setJumpTxid(txid)
    const t = setTimeout(() => setJumpTxid(null), 1600)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replies])

  const { childrenByParent, roots } = useMemo(() => {
    const byTxid = new Set(replies.map((r) => r.txid))
    const map = new Map()
    const topRoots = []
    for (const r of replies) {
      const parent = r.parent_txid
      const isRootChild = parent === rootTxid || !parent || !byTxid.has(parent)
      if (isRootChild) {
        topRoots.push(r)
      } else {
        if (!map.has(parent)) map.set(parent, [])
        map.get(parent).push(r)
      }
    }
    // Keep chronological order within each parent.
    const cmp = (a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0)
    topRoots.sort(cmp)
    for (const arr of map.values()) arr.sort(cmp)
    return { childrenByParent: map, roots: topRoots }
  }, [replies, rootTxid])

  if (roots.length === 0) return null

  return (
    <div className="fcomments">
      {roots.map((c) => (
        <CommentNode
          key={c.txid}
          comment={c}
          childrenByParent={childrenByParent}
          viewerAccountId={viewerAccountId}
          onReplyAdded={onReplyAdded}
          onDeleted={onDeleted}
          depth={0}
          jumpTxid={jumpTxid}
        />
      ))}
    </div>
  )
}
