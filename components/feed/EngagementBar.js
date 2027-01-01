'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import LineIcon from '@/components/LineIcon'
import { useReactionPayment } from '@/components/feed/useReactionPayment'
import { useCanHover } from '@/lib/useCanHover'
import { REACTIONS } from '@/lib/reactions'
import PocketWaitHint from '@/components/pocket/PocketWaitHint'
import { useConfirmDialog } from '@/components/ConfirmDialog'
import { BALANCE_FLASH_HOLD_MS } from '@/lib/pocket/useRollingSats'

// A handle (@name, short) shows as-is; a raw eCash address gets truncated so the
// "who reacted" panel doesn't fill with a 40-char string per reactor.
function truncateAddress(addr) {
  const t = String(addr ?? '').trim()
  if (t.length <= 16) return t
  return `${t.slice(0, 10)}…${t.slice(-4)}`
}

// Canonical profile link for a reactor identity. actor_identity is either a
// "@handle" or an "ecash:…" address; both resolve at /@<bare> (a raw address is
// a real profile too). Mirrors targetHref() in lib/notifFormat.js.
function profileHref(identity) {
  const id = String(identity ?? '')
    .replace(/^@/, '')
    .replace(/^ecash:/i, '')
    .trim()
  return id ? `/@${encodeURIComponent(id)}` : null
}

const countOf = (n, noun) => `${n} ${noun}${n === 1 ? '' : 's'}`

/**
 * Reaction / Repost / Quote controls for a feed post. Reactions are on-chain paid
 * actions: tapping an emoji sends a flat 100 XEC (94/6 to the author, or 100% to
 * the platform for 👎), opens Cashtab/Pocket, and polls /api/feed/react/confirm.
 * Unlike the old ♥ like, you can react as MANY times as you like (paying each) —
 * so there's no "already reacted" lock; the post carries per-emoji pill counts.
 * Repost stays a flat one-per-wallet 100 XEC. Quote is delegated via onQuote.
 *
 * The payment flow lives in useReactionPayment (shared with repost + article
 * comments); this component owns the picker, the pills, and their optimism.
 */
export default function EngagementBar({
  targetTxid,
  reactionCounts = {},
  repostCount = 0,
  quoteCount = 0,
  repostedByViewer = false,
  // Server-known "you've reacted to this post" (cross-device) — fills the trigger.
  reactedByViewer = false,
  canQuote = true,
  // Repost is a FEED mechanic; forum posts hide it (canRepost=false) so their
  // action row reads as a discussion (comments + reactions), not a feed row.
  canRepost = true,
  // Your own post: you can't react to yourself, so the reaction icon opens a
  // "who reacted" list (author-only) instead of the emoji picker.
  isOwnPost = false,
  onQuote,
}) {
  // Per-emoji counts shown as pills. Seeded from the server truth and re-seeded
  // when it changes; an optimistic tap bumps locally until the next feed read
  // catches up (same pattern the like counter used). Key the re-seed on the
  // VALUE — the prop is a fresh object each render, so depending on its identity
  // would loop forever.
  const rcKey = JSON.stringify(reactionCounts || {})
  const [counts, setCounts] = useState(reactionCounts || {})
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    setCounts(reactionCounts || {})
  }, [rcKey])
  const bump = (emoji, delta) =>
    setCounts((c) => {
      const next = { ...c, [emoji]: Math.max(0, (c[emoji] || 0) + delta) }
      if (next[emoji] === 0) delete next[emoji]
      return next
    })

  // The emoji picker reveals on HOVER on desktop (CSS). Touch has no hover, so a
  // TAP on the trigger also toggles it open (.open class) — same as the Pocket
  // chip. An outside pointerdown closes it.
  const [pickerOpen, setPickerOpen] = useState(false)
  // Only drive the picker from mouseenter/leave on hover-capable devices. On a
  // touch phone the emulated mouseenter on tap would open then the click would
  // toggle it back shut — the "have to tap twice" bug — so there the tap goes
  // straight through onClick.
  const canHover = useCanHover()
  const wrapRef = useRef(null)
  // Auto-close timer after a tap-reaction (see react() below) — cleared
  // whenever the picker closes some other way, so a stale timeout can't fire
  // and re-close a picker the viewer has since reopened.
  const closeTimerRef = useRef(null)
  const clearCloseTimer = () => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }
  // Schedule the picker's quiet auto-close: a fixed BALANCE_FLASH_HOLD_MS beat
  // from the tap — the same linger the desktop picker uses. (We briefly anchored
  // this to the Pocket broadcast to match the balance flash exactly, but that
  // landed a beat LATE on touch, so it's back to the plain fixed linger.)
  const scheduleClose = useCallback(() => {
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current)
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null
      setPickerOpen(false)
    }, BALANCE_FLASH_HOLD_MS)
  }, [])
  useEffect(() => {
    if (!pickerOpen) return undefined
    const onDown = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        clearCloseTimer()
        setPickerOpen(false)
      }
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [pickerOpen])
  useEffect(() => clearCloseTimer, [])

  const [confirmDialog, confirmDialogNode] = useConfirmDialog()

  // Repost and quote share one button: where you can quote, it opens a menu of both.
  const [shareOpen, setShareOpen] = useState(false)
  const shareRef = useRef(null)
  useEffect(() => {
    if (!shareOpen) return undefined
    const onDown = (e) => {
      if (!shareRef.current?.contains(e.target)) setShareOpen(false)
    }
    const onKey = (e) => {
      if (e.key === 'Escape') setShareOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [shareOpen])

  const {
    reposts,
    reposted,
    reacted,
    pending,
    starting,
    intent,
    inPagePay,
    notice,
    txidInput,
    setTxidInput,
    undoing,
    startReaction,
    verifyManual,
    cancel,
    undoRepost,
  } = useReactionPayment({
    endpointBase: '/api/feed/react',
    targetTxid,
    repostCount,
    repostedByViewer,
    reactedByViewer,
    onReacted: () => {}, // pill already bumped optimistically; server reconciles
    onReactFailed: (emoji) => bump(emoji, -1), // payment cancelled/failed → undo
  })

  const react = (emoji) => {
    // `starting` covers the brief prepare window so a rapid tap can't bump a pill
    // for a reaction that startingRef then throttles. `pending` only blocks the
    // slow Cashtab-tab path; a Pocket reaction never sets it, so you can react
    // again the instant the previous one is signed.
    if (pending || starting) return
    bump(emoji, +1) // optimistic
    void startReaction('like', undefined, emoji)
    // Leave the picker open a beat instead of snapping shut — room to tap a second
    // (or third) reaction in one sitting — then quietly close on its own, a fixed
    // BALANCE_FLASH_HOLD_MS after the tap (the same linger as the desktop picker).
    scheduleClose()
  }

  const toggleRepost = async () => {
    if (!reposted) {
      await startReaction('repost')
      return
    }
    if (
      await confirmDialog(
        'Undo this repost? The 100 XEC payment you already made isn’t refunded — this only removes it from your reposts and this post’s count.',
        { confirmLabel: 'Undo repost' },
      )
    ) {
      await undoRepost()
    }
  }
  const shares = reposts + (canQuote ? quoteCount : 0)

  // Pills: emojis with a count, most-used first.
  const pills = useMemo(
    () =>
      Object.entries(counts)
        .filter(([, n]) => n > 0)
        .sort((a, b) => b[1] - a[1]),
    [counts],
  )

  // "Who reacted" — own post only. `who`: null (unloaded) | 'loading' | 'error'
  // | array of { identity, emoji }. Fetched fresh each time the panel opens.
  const [whoOpen, setWhoOpen] = useState(false)
  const [who, setWho] = useState(null)
  const toggleWho = () => {
    const opening = !whoOpen
    setWhoOpen(opening)
    if (opening) {
      setWho('loading')
      fetch(`/api/feed/reactions?txid=${targetTxid}`)
        .then((r) => (r.ok ? r.json() : { ok: false }))
        .then((j) => setWho(j.ok ? j.reactors : 'error'))
        .catch(() => setWho('error'))
    }
  }
  // Group the reactor list by emoji, then collapse repeats: a byline appears once
  // with "(N)" when they reacted N>1 times, and raw addresses are truncated — so
  // the panel stays compact (a long address repeated fills the popup off-screen).
  const whoGroups = useMemo(() => {
    if (!Array.isArray(who)) return null
    const byEmoji = new Map() // emoji -> Map(identity -> count)
    for (const r of who) {
      if (!byEmoji.has(r.emoji)) byEmoji.set(r.emoji, new Map())
      const counts = byEmoji.get(r.emoji)
      counts.set(r.identity, (counts.get(r.identity) || 0) + 1)
    }
    return [...byEmoji.entries()]
      .map(([emoji, counts]) => {
        const total = [...counts.values()].reduce((n, v) => n + v, 0)
        const names = [...counts.entries()].map(([identity, n]) => ({
          identity,
          href: profileHref(identity),
          display: truncateAddress(identity) + (n > 1 ? ` (${n})` : ''),
        }))
        return { emoji, names, total }
      })
      .sort((a, b) => b.total - a.total)
  }, [who])

  return (
    <div className="engage">
      <div className="engagebar">
        {/* The picker reveals on hover of this wrap — via JS (mouseenter/leave),
            not CSS :hover, so visibility is entirely governed by `pickerOpen` and
            an auto-close timer can actually close it even while the mouse hasn't
            moved. A transparent CSS bridge still spans the gap so the pointer can
            travel from the button up into the picker without "leaving" the wrap.
            A tap toggles `.open` for touch, where there's no hover. */}
        <span
          className={`reactwrap${pickerOpen ? ' open' : ''}`}
          ref={wrapRef}
          onMouseEnter={
            !isOwnPost && canHover
              ? () => {
                  clearCloseTimer()
                  setPickerOpen(true)
                }
              : undefined
          }
          onMouseLeave={
            !isOwnPost && canHover
              ? () => {
                  clearCloseTimer()
                  setPickerOpen(false)
                }
              : undefined
          }
        >
          <button
            type="button"
            className={`reactbtn${isOwnPost && whoOpen ? ' on' : ''}`}
            disabled={!isOwnPost && Boolean(pending) && !inPagePay}
            aria-haspopup="menu"
            aria-expanded={isOwnPost ? whoOpen : pickerOpen}
            aria-label={isOwnPost ? 'See who reacted' : 'React · 100 XEC'}
            title={
              isOwnPost ? 'See who reacted' : reacted ? 'You reacted · React again · 100 XEC' : 'React · 100 XEC'
            }
            onClick={
              isOwnPost
                ? toggleWho
                : () => {
                    clearCloseTimer()
                    setPickerOpen((v) => !v)
                  }
            }
          >
            {/* Filled heart once you've reacted, so you can tell you already did.
                The ︎ (text variation selector) forces MONOCHROME presentation
                so it takes the icon's own dim color via CSS — never the red heart
                EMOJI (which would clash with the ❤️ reaction). */}
            {!isOwnPost && reacted ? '♥︎+' : '♡+'}
          </button>
          {isOwnPost ? (
            whoOpen ? (
              <div className="whoreacted">
                {who === 'loading' ? (
                  <p className="whonote">Loading…</p>
                ) : who === 'error' ? (
                  <p className="whonote">Couldn’t load reactions.</p>
                ) : whoGroups && whoGroups.length > 0 ? (
                  whoGroups.map(({ emoji, names }) => (
                    <div className="whorow" key={emoji}>
                      <span className="whoemoji" aria-hidden>{emoji}</span>
                      <span className="whonames">
                        {names.map((nm, i) => (
                          <span key={nm.identity}>
                            {i > 0 ? ', ' : ''}
                            {nm.href ? (
                              <Link href={nm.href} className="wholink" title={nm.identity}>
                                {nm.display}
                              </Link>
                            ) : (
                              nm.display
                            )}
                          </span>
                        ))}
                      </span>
                    </div>
                  ))
                ) : (
                  <p className="whonote">No reactions yet.</p>
                )}
              </div>
            ) : null
          ) : !pending ? (
            <div className="reactpicker" role="menu">
              {REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  className="reactopt"
                  role="menuitem"
                  onClick={() => react(emoji)}
                  title={`${emoji} · 100 XEC`}
                >
                  {emoji}
                </button>
              ))}
            </div>
          ) : null}
        </span>

        {canRepost ? (
          <span className="sharewrap" ref={shareRef}>
            <button
              type="button"
              className={`repostbtn${reposted ? ' on' : ''}`}
              onClick={canQuote ? () => setShareOpen((v) => !v) : () => void toggleRepost()}
              disabled={Boolean(pending) || undoing}
              aria-haspopup={canQuote ? 'menu' : undefined}
              aria-expanded={canQuote ? shareOpen : undefined}
              aria-pressed={canQuote ? undefined : reposted}
              aria-label={canQuote ? 'Repost or quote' : reposted ? 'Undo repost' : 'Repost'}
              title={`${countOf(reposts, 'repost')}${canQuote ? `, ${countOf(quoteCount, 'quote')}` : ''}`}
            >
              <LineIcon name="repost" /> {shares > 0 ? shares : ''}
            </button>
            {shareOpen ? (
              <span className="menupop sharepop" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  className="menuitem"
                  onClick={() => {
                    setShareOpen(false)
                    void toggleRepost()
                  }}
                >
                  {reposted ? 'Undo repost' : 'Repost · 100 XEC'}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="menuitem"
                  onClick={() => {
                    setShareOpen(false)
                    onQuote?.()
                  }}
                >
                  Quote
                </button>
              </span>
            ) : null}
          </span>
        ) : null}
      </div>

      {/* Each pill is its OWN flex item at the .engage (display:contents) level
          with a high CSS order, so they sit after the translate button and flow
          inline with the action icons — wrapping one at a time when the row is
          full, aligning left like the reply count (no circle grouping them). */}
      {pills.map(([emoji, n]) => (
        <button
          key={emoji}
          type="button"
          className="reactpill"
          disabled={!isOwnPost && Boolean(pending) && !inPagePay}
          onClick={() => (isOwnPost ? toggleWho() : react(emoji))}
          aria-label={isOwnPost ? `${emoji} reactions — see who` : `React ${emoji}`}
          title={isOwnPost ? 'See who reacted' : `React ${emoji} · 100 XEC`}
        >
          {emoji} {n}
        </button>
      ))}

      {/* The in-page paths (Pocket, or the Cashtab extension's own approval
          popup) show no separate pending panel — but the extension can leave
          this stuck if closing/rejecting its popup doesn't resolve as a clean
          "denied" (it may resolve as 'timeout'/'error' instead, which
          deliberately keeps polling since the tx might still land). Without
          this, that's a hard refresh to escape. */}
      {pending && inPagePay ? (
        <span className="reactcancelrow">
          {notice ? <span className="notice">{notice}</span> : null}
          <button type="button" onClick={cancel} className="linkbtn">
            Cancel
          </button>
        </span>
      ) : pending && intent && !inPagePay ? (
        <div className="reactpay">
          <p className="poll">
            Confirm <strong>{intent.amountXec} XEC</strong> in Cashtab to{' '}
            {intent.emoji ? `react ${intent.emoji}` : pending === 'repost' ? 'repost' : 'react'}…
          </p>
          <PocketWaitHint />
          <details className="manual">
            <summary>Cashtab didn&apos;t open, or already paid?</summary>
            <div style={{ textAlign: 'center', margin: '10px 0 0' }}>
              <a href={intent.cashtabUrl} target="_blank" rel="noreferrer" className="ghost">
                Open in Cashtab
              </a>
            </div>
            <div className="manualrow">
              <input
                value={txidInput}
                onChange={(e) => setTxidInput(e.target.value)}
                placeholder="Paste the transaction ID"
                spellCheck={false}
              />
              <button type="button" onClick={() => void verifyManual()} className="btn">
                Verify
              </button>
            </div>
          </details>
          {notice ? <p className="notice">{notice}</p> : null}
          <div style={{ marginTop: '10px' }}>
            <button type="button" onClick={cancel} className="linkbtn">
              Cancel
            </button>
          </div>
        </div>
      ) : notice ? (
        <p className="notice">{notice}</p>
      ) : null}
      {confirmDialogNode}
    </div>
  )
}
