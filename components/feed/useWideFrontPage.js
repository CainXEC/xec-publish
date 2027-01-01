'use client'
// =============================================================================
//  useWideFrontPage — the home page's front page, filling the screen (desktop).
//
//  `wide` is the reader's choice; the page itself only fills the screen while no
//  article is open (`expanded`). Opening one puts the front page back in its side
//  column with the article beside it, and closing it brings the full page back.
//
//  The list is the same element in both shapes, so this also keeps its place:
//  full page → side column lands on the same story, and back again lands exactly
//  where the reader left off.
//
//  It has its own address, FRONT_PAGE_PATH, so it can be shared, refreshed and
//  come back to. The side column is a desktop thing, so a small screen that opens
//  that address gets the Paper tab, the same list made for phones.
// =============================================================================

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { DESKTOP_MIN } from '@/lib/liveRail'
import { FRONT_PAGE_VIEW } from '@/lib/frontPageLink'

// How far down the full page was when an article was opened from it. Null otherwise.
let fullTop = null

const stories = (column) => [...column.querySelectorAll('[data-story]')]
const headHeight = (column) => column.querySelector('.np-head')?.offsetHeight ?? 0
// In the full page the heading stays put at the top, covering that much of the list.
const topOf = (column, expanded) => column.getBoundingClientRect().top + (expanded ? headHeight(column) : 0)

export function useWideFrontPage({ paneOpen, openSlug }) {
  // The address decides, but it updates a beat late, so a click sets `wide` itself
  // and the address follows.
  const inAddress = useSearchParams().get('view') === FRONT_PAGE_VIEW
  const [wide, setWideState] = useState(inAddress)
  const [lastInAddress, setLastInAddress] = useState(inAddress)
  if (inAddress !== lastInAddress) {
    setLastInAddress(inAddress)
    setWideState(inAddress)
  }
  const expanded = wide && !paneOpen
  const paperRef = useRef(null)
  const place = useRef(null) // the story at the top of the list

  const setWide = useCallback((next) => {
    setWideState(next)
    const url = new URL(window.location.href)
    if (next) url.searchParams.set('view', FRONT_PAGE_VIEW)
    else url.searchParams.delete('view')
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
  }, [])

  const router = useRouter()
  const openedHere = useRef(inAddress)
  useEffect(() => {
    if (openedHere.current && !window.matchMedia(`(min-width: ${DESKTOP_MIN}px)`).matches) {
      router.replace('/paper')
    }
  }, [router])

  /** Call just BEFORE anything that changes the front page's shape. */
  const notePlace = useCallback(() => {
    const column = paperRef.current
    if (!column?.offsetParent) return // hidden: nothing to remember
    if (expanded) fullTop = column.scrollTop
    const top = topOf(column, expanded)
    const first = column.scrollTop < 40 ? null : stories(column).find((el) => el.getBoundingClientRect().bottom > top)
    place.current = first?.dataset.story ?? null
  }, [expanded])

  const was = useRef(expanded)
  const hadPane = useRef(paneOpen)
  useLayoutEffect(() => {
    // Back from another page: the side column's own place (articleRailMemory) was
    // measured beside an article, so it means nothing here.
    if (was.current && fullTop != null && paperRef.current) paperRef.current.scrollTop = fullTop
  }, [])
  useLayoutEffect(() => {
    const changed = was.current !== expanded
    const fromArticle = hadPane.current
    was.current = expanded
    hadPane.current = paneOpen
    const column = paperRef.current
    if (!changed || !column) return
    if (expanded && fromArticle && fullTop != null) {
      column.scrollTop = fullTop
      return
    }
    if (!wide) fullTop = null
    const target = openSlug ?? place.current
    const el = target ? stories(column).find((s) => s.dataset.story === target) : null
    column.scrollTop = el
      ? column.scrollTop + el.getBoundingClientRect().top - topOf(column, expanded) - (openSlug ? 80 : 0)
      : 0
  }, [expanded, wide, paneOpen, openSlug])

  return { wide, expanded, setWide, notePlace, paperRef }
}
