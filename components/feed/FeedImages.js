'use client'

import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { feedImageUrl } from '@/lib/feedImages'

/**
 * The pictures on a feed post / reply / quote / forum post (lib/feedImages —
 * up to 4, carried as [image:<hash>] markers in the post text). One picture
 * shows at its own shape; 2–4 share a 16:9 grid like X. Tap one to see it full
 * size (arrows / swipe-free buttons between several; Esc or a tap outside
 * closes). A picture whose file is gone (removed by an admin, or a marker that
 * never had an upload) shows a quiet "Picture unavailable" box instead.
 *
 * Clicks never bubble to the post row, so tapping a picture doesn't also open
 * the thread.
 */
export default function FeedImages({ hashes, compact = false, urlFor = feedImageUrl }) {
  const list = Array.isArray(hashes) ? hashes.filter(Boolean) : []
  const [open, setOpen] = useState(-1)
  const [broken, setBroken] = useState(() => new Set())

  const markBroken = useCallback((h) => {
    setBroken((prev) => {
      if (prev.has(h)) return prev
      const next = new Set(prev)
      next.add(h)
      return next
    })
  }, [])

  if (list.length === 0) return null
  const n = list.length

  // The same picture can appear more than once, so cells are keyed by position.
  const cell = (h, i) =>
    broken.has(h) ? (
      <div key={`${i}-${h}`} className="fimg-cell fimg-gone">
        Picture unavailable
      </div>
    ) : (
      <button
        key={`${i}-${h}`}
        type="button"
        className="fimg-cell"
        aria-label={n > 1 ? `Open picture ${i + 1} of ${n}` : 'Open picture'}
        onClick={(e) => {
          e.stopPropagation()
          e.preventDefault()
          setOpen(i)
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={urlFor(h)} alt="" loading="lazy" decoding="async" onError={() => markBroken(h)} />
      </button>
    )

  return (
    <>
      <div
        className={`fimg fimg-${n}${compact ? ' fimg-compact' : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        {list.map(cell)}
      </div>
      {open >= 0 ? (
        <Lightbox
          hashes={list.filter((h) => !broken.has(h))}
          // Position of the tapped cell among the pictures that loaded.
          start={list.slice(0, open).filter((h) => !broken.has(h)).length}
          onClose={() => setOpen(-1)}
          urlFor={urlFor}
        />
      ) : null}
    </>
  )
}

/** Full-size viewer, rendered into <body> so no post styling or transform clips it.
 *  Also used by article bodies (components/ArticleProse). */
export function Lightbox({ hashes, start, onClose, urlFor = feedImageUrl }) {
  const [i, setI] = useState(start)
  const n = hashes.length
  const go = useCallback((d) => setI((x) => (x + d + n) % n), [n])

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowRight' && n > 1) go(1)
      else if (e.key === 'ArrowLeft' && n > 1) go(-1)
    }
    window.addEventListener('keydown', onKey)
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prevOverflow
    }
  }, [go, n, onClose])

  if (n === 0 || typeof document === 'undefined') return null
  const h = hashes[Math.min(i, n - 1)]

  const stop = (fn) => (e) => {
    e.stopPropagation()
    fn()
  }

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Picture"
      onClick={stop(onClose)}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1000,
        background: 'rgba(0,0,0,0.92)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '48px 12px',
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={urlFor(h)}
        alt=""
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', borderRadius: 6 }}
      />
      <button type="button" aria-label="Close" onClick={stop(onClose)} style={{ ...LB_BTN, top: 10, right: 10 }}>
        ✕
      </button>
      {n > 1 ? (
        <>
          <button
            type="button"
            aria-label="Previous picture"
            onClick={stop(() => go(-1))}
            style={{ ...LB_BTN, left: 10, top: '50%', transform: 'translateY(-50%)' }}
          >
            ‹
          </button>
          <button
            type="button"
            aria-label="Next picture"
            onClick={stop(() => go(1))}
            style={{ ...LB_BTN, right: 10, top: '50%', transform: 'translateY(-50%)' }}
          >
            ›
          </button>
          <div
            style={{
              position: 'absolute',
              bottom: 14,
              left: 0,
              right: 0,
              textAlign: 'center',
              color: '#cfd8d4',
              font: '12px/1 ui-monospace, SFMono-Regular, Menlo, monospace',
              pointerEvents: 'none',
            }}
          >
            {i + 1} / {n}
          </div>
        </>
      ) : null}
    </div>,
    document.body,
  )
}

const LB_BTN = {
  position: 'absolute',
  width: 40,
  height: 40,
  borderRadius: 20,
  border: '1px solid rgba(255,255,255,0.25)',
  background: 'rgba(0,0,0,0.55)',
  color: '#fff',
  fontSize: 20,
  lineHeight: '38px',
  textAlign: 'center',
  cursor: 'pointer',
  padding: 0,
}
