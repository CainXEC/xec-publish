'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import XEmbed from '@/components/feed/XEmbed'
import EgiftEmbed from '@/components/feed/EgiftEmbed'
import { Lightbox } from '@/components/feed/FeedImages'
import { extractEgiftHref } from '@/lib/egiftLinks'

const SLOTS = 'div.xembed-slot[data-x-id], div.egift-slot[data-egift]'
const PICTURES = 'div.pimg-slot[data-image] > img'

// A picture whose file is gone (removed by an admin) shows a quiet box instead
// of a broken-image icon — same as the feed's "Picture unavailable".
function markPictureGone(img) {
  img.closest('.pimg-slot')?.classList.add('pimg-gone')
}

/**
 * An article body: the server-sanitized HTML, plus the pieces of it that have
 * to be live React — embedded X posts and eGift cards. The stored body only
 * holds an empty placeholder for each (`<div class="xembed-slot" data-x-id="…">`,
 * `<div class="egift-slot" data-egift="…">`, see lib/articleBodyLinks); after the
 * HTML is in the DOM, each placeholder gets its card portaled into it. Re-scans whenever the HTML changes (a
 * translation swap, an unlock revealing the rest), since React replaces the
 * whole subtree — and every placeholder — when it re-sets innerHTML.
 *
 * Pictures (lib/articleImages) arrive as plain <img>s the server already put in
 * (paid ones only — lib/sanitizePostBodyHtml); here they just get a tap-to-
 * enlarge viewer and a "Picture unavailable" box when a file is gone.
 *
 * Everything else about the body is unchanged: same element, same className,
 * same sanitized bytes. YouTube needs none of this (a plain iframe).
 */
export default function ArticleProse({ html, className = 'prose' }) {
  const ref = useRef(null)
  const [slots, setSlots] = useState([])
  // The full-size viewer: { hashes, start } while open.
  const [viewer, setViewer] = useState(null)
  // MUST be referentially stable: React 19 re-writes innerHTML whenever the
  // dangerouslySetInnerHTML OBJECT changes, not just its string — so a fresh
  // { __html } on the re-render that adds the portals wiped every placeholder
  // (and the card inside it) right after it was found.
  const inner = useMemo(() => ({ __html: html }), [html])

  // Reading the DOM that innerHTML just produced IS syncing with an external
  // system — the placeholders only exist after commit — so the setState below
  // is the intended pattern here, not a derived-state shortcut.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    const root = ref.current
    if (!root || !html || !/xembed-slot|egift-slot/.test(html)) {
      setSlots((prev) => (prev.length ? [] : prev))
      return
    }
    const found = []
    for (const el of root.querySelectorAll(SLOTS)) {
      const gift = extractEgiftHref(el.getAttribute('data-egift'))
      const id = el.getAttribute('data-x-id') || ''
      if (gift) found.push({ el, key: gift, card: <EgiftEmbed href={gift} /> })
      else if (/^\d{1,20}$/.test(id)) found.push({ el, key: id, card: <XEmbed id={id} /> })
    }
    setSlots(found)
  }, [html])
  /* eslint-enable react-hooks/set-state-in-effect */

  // Pictures: tap to enlarge (arrows step through every picture in the body),
  // and catch files that fail to load. Listeners sit on the container, so they
  // survive the innerHTML swaps (translation, unlock) that replace the images.
  useEffect(() => {
    const root = ref.current
    if (!root || !html || !html.includes('pimg-slot')) return undefined
    // A load error that fired before this effect ran (the server-rendered image
    // failed early) leaves a finished image with no size.
    for (const img of root.querySelectorAll(PICTURES)) {
      if (img.complete && img.naturalWidth === 0) markPictureGone(img)
    }
    const onError = (e) => {
      if (e.target instanceof HTMLImageElement && e.target.matches(PICTURES)) markPictureGone(e.target)
    }
    const onClick = (e) => {
      const img = e.target instanceof Element ? e.target.closest(PICTURES) : null
      if (!img || img.closest('.pimg-gone')) return
      const shown = [...root.querySelectorAll(PICTURES)].filter((el) => !el.closest('.pimg-gone'))
      const hashes = shown.map((el) => el.parentElement.getAttribute('data-image'))
      setViewer({ hashes, start: Math.max(0, shown.indexOf(img)) })
    }
    root.addEventListener('error', onError, true) // load errors don't bubble
    root.addEventListener('click', onClick)
    return () => {
      root.removeEventListener('error', onError, true)
      root.removeEventListener('click', onClick)
    }
  }, [html])

  return (
    <>
      <div ref={ref} className={className} dangerouslySetInnerHTML={inner} />
      {slots.map(({ el, key, card }, i) => createPortal(card, el, `${i}-${key}`))}
      {viewer ? (
        <Lightbox hashes={viewer.hashes} start={viewer.start} onClose={() => setViewer(null)} />
      ) : null}
    </>
  )
}
