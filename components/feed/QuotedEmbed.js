'use client'

import LineIcon from '@/components/LineIcon'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import HandleCardImage from '@/components/HandleCardImage'
import Avatar from '@/components/Avatar'
import { isSelectingWithin, wasDrag } from '@/lib/selectionGuard'
import { labelEgiftLinks } from '@/lib/egiftLinks'
import FeedImages from '@/components/feed/FeedImages'
import { imageHashesForPost, stripImageMarkers } from '@/lib/feedImages'

function truncateAddress(addr) {
  const t = String(addr ?? '').trim()
  if (t.length <= 16) return t
  return `${t.slice(0, 10)}…${t.slice(-4)}`
}

function QuotedByline({ identity, color, avatar }) {
  const id = typeof identity === 'string' ? identity.trim() : ''
  if (id.startsWith('@')) {
    return (
      <Link href={`/@${id.slice(1)}`} className="qbyline" style={color ? { '--hc': color } : undefined}>
        <Avatar picture={avatar} handle={id} tile size={26} gap={7} />
        {id.slice(1)}
      </Link>
    )
  }
  // A handle-less author still has a profile at /@<address> — link it too.
  return (
    <Link href={`/@${id.replace(/^ecash:/i, '')}`} className="qaddr" title={id}>
      <Avatar tile size={26} gap={7} />
      {truncateAddress(id)}
    </Link>
  )
}

// Longer quoted bodies are clamped to a couple of lines inside the embed; the
// full post is one tap away by opening it.
const QUOTE_CLAMP_CHARS = 220

/**
 * A compact, bordered preview of a quoted post, embedded inside a quote post (or
 * the quote composer). Clicking it opens the quoted post's thread. `post` is the
 * shallow preview shape from getFeed (may be a tombstone), or null when the
 * quoted post could not be found.
 */
export default function QuotedEmbed({ post, interactive = true, onOpenThread = null }) {
  const router = useRouter()

  if (post == null) {
    return <div className="quoted quoted-gone">Quoted post unavailable.</div>
  }

  // The quoted post's pictures show (smaller) under its text, not as markers.
  const body = stripImageMarkers(labelEgiftLinks(post.content))
  const shown =
    body.length > QUOTE_CLAMP_CHARS ? `${body.slice(0, QUOTE_CLAMP_CHARS).trimEnd()}…` : body

  const go = (e) => {
    if (!interactive) return
    if (e.target.closest('a, button')) return
    // Highlighting the quoted text to copy it ends in a click — don't treat that
    // as a tap-to-open (same guard the parent post card uses).
    if (wasDrag(e) || isSelectingWithin(e.currentTarget)) return
    // Host pages with a center reading pane open the quoted thread in place.
    if (onOpenThread) {
      onOpenThread(post.txid)
      return
    }
    router.push(`/feed/${post.txid}`)
  }

  return (
    <div
      className="quoted"
      onClick={interactive ? go : undefined}
      role={interactive ? 'link' : undefined}
      tabIndex={interactive ? 0 : undefined}
      style={interactive ? { cursor: 'pointer' } : undefined}
    >
      {/* A shared forum post/comment gets a label chip so it reads as forum
          content, not a plain quote. */}
      {post.forumSlug ? (
        <div className="qforum">
          <span aria-hidden>{post.isForumComment ? <LineIcon name="comment" /> : '📌'}</span>{' '}
          {post.isForumComment ? 'Comment in' : 'Post in'}{' '}
          <span className="qforum-slug">/f/{post.forumSlug}</span>
        </div>
      ) : null}
      <div className="qmeta">
        <QuotedByline
          identity={post.displayIdentity ?? post.author_identity}
          color={post.displayColor}
          avatar={post.displayAvatar}
        />
      </div>
      {/* Forum topics carry a title — lead with it so the embed reads like a
          Reddit link preview (title, then a taste of the body). */}
      {!post.deleted && post.title ? <p className="qtitle">{post.title}</p> : null}
      {shown || post.deleted ? (
        <p className="qbody">
          {post.deleted ? <span className="tombstone">This post was deleted.</span> : shown}
        </p>
      ) : null}
      <FeedImages hashes={imageHashesForPost(post)} compact />
      {/* Quoting a mint announcement is the buyer's "that's me!" moment — the
          card art shows here (and on the thread page) even though timeline
          rows render announcements as compact text. */}
      {!post.deleted && post.card_kind === 'handle_mint' && post.image_url ? (
        <HandleCardImage
          className="qmint-img"
          src={post.image_url}
          handle={typeof post.card_meta?.handle === 'string' ? post.card_meta.handle : null}
          loading="lazy"
        />
      ) : null}
    </div>
  )
}
