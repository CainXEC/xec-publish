'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import XEmbed from '@/components/feed/XEmbed'
import EgiftEmbed from '@/components/feed/EgiftEmbed'
import { extractEgiftHref } from '@/lib/egiftLinks'

const SLOTS = 'div.xembed-slot[data-x-id], div.egift-slot[data-egift]'

/**
 * An article body: the server-sanitized HTML, plus the pieces of it that have
 * to be live React — embedded X posts and eGift cards. The stored body only
 * holds an empty placeholder for each (`<div class="xembed-slot" data-x-id="…">`,
 * `<div class="egift-slot" data-egift="…">`, see lib/articleBodyLinks); after the
 * HTML is in the DOM, each placeholder gets its card portaled into it. Re-scans whenever the HTML changes (a
 * translation swap, an unlock revealing the rest), since React replaces the
 * whole subtree — and every placeholder — when it re-sets innerHTML.
 *
 * Everything else about the body is unchanged: same element, same className,
 * same sanitized bytes. YouTube needs none of this (a plain iframe).
 */
export default function ArticleProse({ html, className = 'prose' }) {
  const ref = useRef(null)
  const [slots, setSlots] = useState([])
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

  return (
    <>
      <div ref={ref} className={className} dangerouslySetInnerHTML={inner} />
      {slots.map(({ el, key, card }, i) => createPortal(card, el, `${i}-${key}`))}
    </>
  )
}
