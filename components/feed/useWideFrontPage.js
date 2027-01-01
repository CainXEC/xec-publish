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
// =============================================================================

import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { isBackNavigation } from '@/components/ScrollToTopOnRouteChange'

// Survives a visit to another page in this tab, for the browser's Back button. A
// full page load starts on the feed. Only written in the browser, so the first
// client render always matches the server's.
let keptWide = false
// How far down the full page was when an article was opened from it. Null otherwise.
let fullTop = null

const stories = (column) => [...column.querySelectorAll('[data-story]')]
const headHeight = (column) => column.querySelector('.np-head')?.offsetHeight ?? 0
// In the full page the heading stays put at the top, covering that much of the list.
const topOf = (column, expanded) => column.getBoundingClientRect().top + (expanded ? headHeight(column) : 0)

export function useWideFrontPage({ paneOpen, openSlug }) {
  const [wide, setWideState] = useState(() => keptWide && isBackNavigation())
  const expanded = wide && !paneOpen
  const paperRef = useRef(null)
  const place = useRef(null) // the story at the top of the list

  const setWide = useCallback((next) => {
    keptWide = next
    setWideState(next)
  }, [])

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
