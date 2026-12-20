'use client'

import Link from 'next/link'
import { mentionLabel, tokenizeContent } from '@/lib/contentLinks'
import { egiftLinkLabel } from '@/lib/egiftLinks'
import { labelImageMarkers } from '@/lib/feedImages'

/**
 * Render a plain-text feed body with the inline links the feed allows:
 * @handle mentions link to /@handle (an @address mention too, shown shortened), same-site URLs (proofofwriting.com) link to
 * their relative path, and an X/Twitter or e.cash URL is a live OUTBOUND link
 * (opens in a new tab — the allowed external hosts, no embed). All other text —
 * including any other EXTERNAL URL — is emitted verbatim (JSX-escaped), so it
 * reads as inert text. The FIRST on-site article/feed-post link is handled
 * separately as an embed below the body (it's stripped from this text upstream);
 * anything left here linkifies inline.
 */
export default function FeedBody({ text }) {
  // Trim leading/trailing whitespace so trailing blank lines never render as dead
  // space under a post (bodies render with white-space:pre-wrap). Interior line
  // breaks are preserved. New posts arrive already trimmed (ComposeBox); this also
  // cleans up older posts stored before that trimming.
  // Surfaces that show a post's pictures strip the [image:…] markers upstream;
  // any surface that doesn't still never shows the raw marker — it reads
  // "[picture]".
  const tokens = tokenizeContent(typeof text === 'string' ? labelImageMarkers(text).trim() : text)
  if (tokens.length === 0) return null
  return tokens.map((t, i) => {
    if (t.type === 'mention') {
      return (
        <Link key={i} href={`/@${t.handle}`} className="mention" onClick={(e) => e.stopPropagation()}>
          {mentionLabel(t.handle)}
        </Link>
      )
    }
    if (t.type === 'link') {
      return (
        <Link key={i} href={t.href} className="mention" onClick={(e) => e.stopPropagation()}>
          {t.value}
        </Link>
      )
    }
    if (t.type === 'extlink') {
      // Outbound link to a whitelisted external site (EXTERNAL_LINK_DOMAINS) —
      // new tab, and rel guards against tab-nabbing + referrer/SEO leakage. The
      // href is always an absolute http(s) URL to an allowed external host.
      return (
        <a
          key={i}
          href={t.href}
          className="mention extlink"
          target="_blank"
          rel="noopener noreferrer nofollow"
          onClick={(e) => e.stopPropagation()}
        >
          {egiftLinkLabel(t.href) ?? t.value}
        </a>
      )
    }
    return <span key={i}>{t.value}</span>
  })
}
