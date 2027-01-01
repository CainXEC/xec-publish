'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { HandleCardPreview } from '@/components/HandleCardImage'
import { feedImageUrl } from '@/lib/feedImages'
import { AVATAR_RADIUS, parseAvatarRef } from '@/lib/avatarRef'

// The enlarged copy shown on hover. Pictures are stored 400px wide (the handle cards
// are 1024), so this stays under that rather than matching the cards' 420.
const PREVIEW_SIZE = 300
// A picture sits on nearly every post, so a pointer merely passing over one (or a
// feed scrolling by under a still pointer) must not flash a popup.
const HOVER_DELAY_MS = 150

/**
 * Hovering a picture floats a larger copy of it, like the handle cards do.
 *
 * MOUSE ONLY, checked per event: pictures sit inside links, and iOS Safari swallows
 * the first tap on a link whose hover handler changes the page.
 */
function useEnlarge(enabled) {
  const [anchor, setAnchor] = useState(null)
  const timer = useRef(null)

  const hide = useCallback(() => {
    clearTimeout(timer.current)
    setAnchor(null)
  }, [])

  const enter = useCallback((e) => {
    if (e.pointerType !== 'mouse') return
    const el = e.currentTarget
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      const r = el.getBoundingClientRect()
      if (r.width > 0) setAnchor({ el, cx: r.left + r.width / 2, top: r.top, bottom: r.bottom })
    }, HOVER_DELAY_MS)
  }, [])

  useEffect(() => () => clearTimeout(timer.current), [])

  // The popup is pinned to the screen, so it can't stay once its picture moves away.
  useEffect(() => {
    if (!anchor) return undefined
    const onScroll = (e) => {
      if (e.target.contains(anchor.el)) hide() // not some other pane's scrolling
    }
    window.addEventListener('scroll', onScroll, { capture: true, passive: true })
    return () => window.removeEventListener('scroll', onScroll, { capture: true })
  }, [anchor, hide])

  return {
    anchor,
    // Pressing closes it too: the click may open something over a page that stays mounted.
    handlers: enabled ? { onPointerEnter: enter, onPointerLeave: hide, onPointerDown: hide } : null,
  }
}

/** Stands in for a missing picture: the first letter of the handle in its own color
 *  (inherited from the byline), or a plain figure for an account with no handle. */
function InitialTile({ handle, size, gap, style }) {
  const initial = [...String(handle ?? '').replace(/^@/, '')][0]?.toUpperCase()
  return (
    <span
      aria-hidden
      className="pfp-tile"
      style={{
        display: 'inline-flex',
        flex: 'none',
        alignItems: 'center',
        justifyContent: 'center',
        width: size,
        height: size,
        marginRight: gap,
        borderRadius: '24%',
        verticalAlign: 'middle',
        background: 'color-mix(in srgb, currentColor 15%, transparent)',
        font: `400 ${Math.round(size * 0.54)}px/1 Georgia, 'Times New Roman', serif`,
        textShadow: 'none',
        ...style,
      }}
    >
      {initial ?? (
        <svg width={size * 0.55} height={size * 0.55} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d="M12 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM5 20a7 7 0 0 1 14 0" />
        </svg>
      )}
    </span>
  )
}

/**
 * A profile picture: a small circle or square (its owner's choice) set just before a
 * name, or a big one on the profile page. Renders NOTHING when there's no picture — or when its file is gone
 * (removed by an admin) — so a name without one looks exactly as it always has.
 * (`fallback` replaces that nothing, for the one spot that needs an icon; `tile`
 * replaces it with an initial, so everyone in the feed has a face.)
 *
 * Callers pass the picture that came with the live handle (displayAvatar, `avatar` in
 * the handle maps — see lib/avatarRef); an account with no live handle never has one.
 *
 * Hovering it shows it larger, captioned with `handle` (`enlarge={false}` to opt out).
 *
 * Styled inline because it sits inside several separately-scoped themes (feed,
 * article, dashboard, search). Decorative: the name beside it is the label.
 */
export default function Avatar({
  picture,
  handle = null,
  size = 34,
  gap = 9,
  style,
  fallback = null,
  tile = false,
  enlarge = true,
}) {
  const parsed = parseAvatarRef(picture)
  const hash = parsed?.hash ?? null
  const [brokenHash, setBrokenHash] = useState(null)
  const { anchor, handlers } = useEnlarge(enlarge)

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

  if (!hash || brokenHash === hash) {
    return tile ? <InitialTile handle={handle} size={size} gap={gap} style={style} /> : fallback
  }
  const src = feedImageUrl(hash)
  const radius = AVATAR_RADIUS[parsed.shape]
  const name = String(handle ?? '').replace(/^@/, '')
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        ref={check}
        src={src}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        decoding="async"
        className="pfp"
        onError={() => setBrokenHash(hash)}
        {...handlers}
        style={{
          display: 'inline-block',
          flex: 'none',
          width: size,
          height: size,
          maxWidth: 'none',
          marginRight: gap,
          borderRadius: radius,
          objectFit: 'cover',
          verticalAlign: 'middle',
          background: 'var(--panel2, rgba(127,127,127,.15))',
          ...style,
        }}
      />
      {anchor
        ? createPortal(
            <HandleCardPreview
              anchor={anchor}
              src={src}
              label={name ? `@${name}` : null}
              size={PREVIEW_SIZE}
              radius={radius}
            />,
            document.body,
          )
        : null}
    </>
  )
}
