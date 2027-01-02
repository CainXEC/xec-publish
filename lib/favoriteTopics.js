// =============================================================================
//  lib/favoriteTopics.js — the topics this reader wants first on the front page.
//
//  The browser's copy is what the page goes by, so it works signed out. Signed in,
//  they're saved to the account too, and the front page's first page brings the
//  account's copy back (app/api/articles/rail), which is how another device learns
//  them.
//
//  Browser only. The hook is useFavoriteTopics, below.
// =============================================================================

import { useSyncExternalStore } from 'react'
import { cleanTopics } from '@/lib/topics'

const KEY = 'pow:favorite-topics'
const NONE = []
const listeners = new Set()

let current = null // null until read from storage
let saves = 0

const read = () => {
  try {
    return cleanTopics((localStorage.getItem(KEY) ?? '').split(','))
  } catch {
    return NONE
  }
}

export const favoriteTopics = () => (current ??= read())

/** Goes up with every save. A list fetched before the latest save is out of date. */
export const favoriteTopicsVersion = () => saves

/** Remember `topics` in this browser. */
export function keepFavoriteTopics(topics) {
  const next = cleanTopics(topics)
  if (next.join() === favoriteTopics().join()) return
  current = next
  try {
    localStorage.setItem(KEY, next.join())
  } catch {
    /* storage blocked — the choice just lasts until reload */
  }
  listeners.forEach((l) => l())
}

/** The reader's own change: saved to their account if they're signed in, then kept
 *  here. Throws, changing nothing, if the account couldn't be updated. */
export async function saveFavoriteTopics(topics) {
  const res = await fetch('/api/topics/favorites', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ topics }),
  })
  if (!res.ok && res.status !== 401) throw new Error('Could not save your topics.')
  saves += 1
  keepFavoriteTopics(topics)
}

function subscribe(onChange) {
  const fromOtherTab = (e) => {
    if (e.key !== KEY) return
    current = null
    onChange()
  }
  listeners.add(onChange)
  window.addEventListener('storage', fromOtherTab)
  return () => {
    listeners.delete(onChange)
    window.removeEventListener('storage', fromOtherTab)
  }
}

/** Live view of the reader's topics. Empty on the server and while hydrating. */
export const useFavoriteTopics = () => useSyncExternalStore(subscribe, favoriteTopics, () => NONE)
