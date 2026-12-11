// =============================================================================
//  lib/liveRail.js — is the desktop "Live on proofofwriting" rail open?
//
//  The rail starts CLOSED: the home feed, threads, forums and articles are two
//  columns (front page + reading column) and the top bar's "● 4 online" pill
//  (components/feed/LivePill.js) opens the rail as a third. The choice is
//  remembered per browser.
//
//  The state lives in one place, <html data-live-rail="open">, so CSS alone can
//  lay the page out. layout.tsx's head script sets it BEFORE first paint, so a
//  returning reader who keeps the rail open never sees the columns jump. It's a
//  data attribute, not a class, because React owns <html className> and would
//  drop a class it doesn't know about if the theme prop ever re-rendered.
//
//  No 'use client' and no React here: the root layout (a server component)
//  imports the script string. The hook is lib/useLiveRailOpen.js.
// =============================================================================

/** The width the desktop shell starts at (the bottom bar owns anything below). */
export const DESKTOP_MIN = 1100

const KEY = 'pow:live-rail'
const EVENT = 'pow:live-rail'

/** Runs in <head>, before first paint. */
export const liveRailInitScript = `(function(){try{if(localStorage.getItem("${KEY}")==="open")document.documentElement.setAttribute("data-live-rail","open")}catch(e){}})();`

export function isLiveRailOpen() {
  return document.documentElement.getAttribute('data-live-rail') === 'open'
}

export function setLiveRailOpen(open) {
  const root = document.documentElement
  if (open) root.setAttribute('data-live-rail', 'open')
  else root.removeAttribute('data-live-rail')
  try {
    if (open) localStorage.setItem(KEY, 'open')
    else localStorage.removeItem(KEY)
  } catch {
    /* storage blocked — the choice just lasts until reload */
  }
  window.dispatchEvent(new Event(EVENT))
}

export function subscribeLiveRail(onChange) {
  window.addEventListener(EVENT, onChange)
  return () => window.removeEventListener(EVENT, onChange)
}
