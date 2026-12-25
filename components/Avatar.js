'use client'

import { useCallback, useState } from 'react'
import { feedImageUrl } from '@/lib/feedImages'
import { AVATAR_RADIUS, parseAvatarRef } from '@/lib/avatarRef'

/**
 * A profile picture: a small circle or square (its owner's choice) set just before a
 * name, or a big one on the profile page. Renders NOTHING when there's no picture — or when its file is gone
 * (removed by an admin) — so a name without one looks exactly as it always has.
 * (`fallback` replaces that nothing, for the one spot that needs an icon.)
 *
 * Callers pass the picture that came with the live handle (displayAvatar, `avatar` in
 * the handle maps — see lib/avatarRef); an account with no live handle never has one.
 *
 * Styled inline because it sits inside several separately-scoped themes (feed,
 * article, dashboard, search). Decorative: the name beside it is the label.
 */
export default function Avatar({ picture, size = 34, gap = 9, style, fallback = null }) {
  const parsed = parseAvatarRef(picture)
  const hash = parsed?.hash ?? null
  const [brokenHash, setBrokenHash] = useState(null)

  // A server-rendered <img> can fail BEFORE React attaches onError, so look at the
  // element on mount. "Complete but empty" isn't proof (some browsers say that of a
  // lazy picture they haven't started), so load it once more to be sure.
  const check = useCallback(
    (el) => {
      if (!el || !el.complete || el.naturalWidth > 0) return
      const probe = new Image()
      probe.onerror = () => setBrokenHash(hash)
      probe.src = feedImageUrl(hash)
    },
    [hash],
  )

  if (!hash || brokenHash === hash) return fallback
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={check}
      src={feedImageUrl(hash)}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      decoding="async"
      className="pfp"
      onError={() => setBrokenHash(hash)}
      style={{
        display: 'inline-block',
        flex: 'none',
        width: size,
        height: size,
        maxWidth: 'none',
        marginRight: gap,
        borderRadius: AVATAR_RADIUS[parsed.shape],
        objectFit: 'cover',
        verticalAlign: 'middle',
        background: 'var(--panel2, rgba(127,127,127,.15))',
        ...style,
      }}
    />
  )
}
