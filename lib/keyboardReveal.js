/**
 * Keeping a composer (text box + its Pay row) above the on-screen keyboard.
 *
 * Everywhere but iOS, `scrollIntoView` understands the keyboard and is all we
 * need. iOS Safari does not, in two ways that together made the whole screen
 * flip up and down on EVERY LETTER typed:
 *   1. "The bottom of the viewport" ignores the keyboard, so block:'end' aims
 *      behind it.
 *   2. With the keyboard up, iOS lets the page sit scrolled PAST its normal end
 *      (short threads need that to lift the box clear). Any scroll a script asks
 *      for is clamped to the normal end — so even "scroll 10px further up" throws
 *      the page back DOWN and the box lands behind the keyboard. iOS then pulls
 *      the caret back into view on the next keystroke, and round it goes.
 *
 * So on iOS we measure against the visual viewport, only ever scroll by a
 * distance we know can't be clamped, and lend the page some spare room at its end
 * while the keyboard is up so there's somewhere to scroll to.
 */

// Feature-detects iOS/iPadOS WebKit (every iOS browser) without sniffing the UA.
export function isIOSWebKit() {
  return typeof CSS !== 'undefined' && Boolean(CSS.supports?.('-webkit-touch-callout', 'none'))
}

// iOS clamps against something close to the full screen height, not innerHeight;
// this much extra keeps us clear of the clamp without knowing its exact value.
const CLAMP_SLACK_PX = 40
const SPARE_ROOM = '75vh'

/**
 * How far to scroll so the box's bottom clears the keyboard. Never negative
 * (scrolling down is what put the box behind the keyboard), never so far that the
 * text slides under the sticky header (iOS would yank it back), and never more
 * than `scrollRoom`. Distances too small to matter are 0, so it settles.
 */
export function revealDistance({
  boxTop,
  boxBottom,
  viewTop,
  viewBottom,
  scrollRoom,
  margin = 12,
  header = 72,
}) {
  const hidden = boxBottom + margin - viewBottom
  const headroom = boxTop - (viewTop + header)
  const distance = Math.min(hidden, headroom, scrollRoom)
  return distance > 4 ? Math.round(distance) : 0
}

// The compose sheet is its own fixed layer; scrolling the window from inside it
// would move the page behind. Returns null when the window is the scroller.
function nestedScroller(el) {
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const { overflowY, position } = getComputedStyle(p)
    if (position === 'fixed') return p
    if (/auto|scroll/.test(overflowY) && p.scrollHeight > p.clientHeight) return p
  }
  return null
}

/** Bring `bottomEl` (the end of the composer) above the keyboard. */
export function revealComposer(textarea, bottomEl, { smooth = false } = {}) {
  if (!textarea || !bottomEl) return
  const behavior = smooth ? 'smooth' : 'auto'
  const vv = window.visualViewport
  if (!vv || !isIOSWebKit()) {
    bottomEl.scrollIntoView({ behavior, block: 'end' })
    return
  }
  const nested = nestedScroller(textarea)
  const scrollRoom = nested
    ? nested.scrollHeight - nested.clientHeight - nested.scrollTop
    : document.documentElement.scrollHeight - window.screen.height - CLAMP_SLACK_PX - window.scrollY
  const top = revealDistance({
    boxTop: textarea.getBoundingClientRect().top,
    boxBottom: bottomEl.getBoundingClientRect().bottom,
    viewTop: vv.offsetTop,
    viewBottom: vv.offsetTop + vv.height,
    scrollRoom,
  })
  if (top) (nested ?? window).scrollBy({ top, behavior })
}

// Composers currently holding the spare room open (usually zero or one).
const holders = new Set()
let releaseTimer = null

/** Lend the page spare room at its end while the keyboard is up (iOS only). */
export function holdKeyboardRoom(id) {
  if (!isIOSWebKit()) return
  clearTimeout(releaseTimer)
  holders.add(id)
  document.body.style.paddingBottom = SPARE_ROOM
}

/** Give it back. Delayed, so tapping Pay (which blurs the text box first) doesn't
 *  shift the page out from under the finger mid-tap. */
export function releaseKeyboardRoom(id) {
  if (!holders.delete(id) || holders.size) return
  clearTimeout(releaseTimer)
  releaseTimer = setTimeout(() => {
    if (!holders.size) document.body.style.paddingBottom = ''
  }, 400)
}
