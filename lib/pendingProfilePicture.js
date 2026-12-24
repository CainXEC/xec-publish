// Per-browser record of a profile picture being paid for, so a payment whose
// confirm never ran (the page reloaded or was left during the Cashtab round-trip)
// is finished on the next visit to profile settings. One slot, kept at most a day.
// Same idea as lib/forums/pendingForumCreate.

const KEY = 'pow_pending_profile_picture_v1'
const TTL_MS = 24 * 60 * 60 * 1000

export function savePendingPicture(entry) {
  if (typeof window === 'undefined' || !entry?.hash) return
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ ...entry, savedAt: Date.now() }))
  } catch {
    /* storage full/disabled — recovery is best-effort */
  }
}

export function loadPendingPicture() {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(KEY)
    if (!raw) return null
    const e = JSON.parse(raw)
    if (!e?.hash || Date.now() - (e.savedAt || 0) > TTL_MS) {
      window.localStorage.removeItem(KEY)
      return null
    }
    return e
  } catch {
    return null
  }
}

/** Forget the pending payment — only if it's still the one for `hash`. */
export function clearPendingPicture(hash) {
  if (typeof window === 'undefined') return
  try {
    const e = loadPendingPicture()
    if (e && hash && e.hash !== hash) return
    window.localStorage.removeItem(KEY)
  } catch {
    /* ignore */
  }
}
