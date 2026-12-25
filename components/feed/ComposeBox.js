'use client'

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import {
  priceFeedPost,
  FEED_MAX_CHARS,
  FEED_YOUTUBE_SURCHARGE_XEC,
  FEED_X_EMBED_SURCHARGE_XEC,
  FEED_IMAGE_SURCHARGE_XEC,
} from '@/lib/feedPricing'
import { withImageMarkers, FEED_IMAGE_MAX } from '@/lib/feedImages'
import { useComposerImages, imageFilesFrom } from '@/components/feed/useComposerImages'
import { normalizePoll } from '@/lib/feedPoll'
import QuotedEmbed from '@/components/feed/QuotedEmbed'
import EmojiPicker from '@/components/EmojiPicker'
import EcashIcon from '@/components/EcashIcon'
import { useMentionSuggest } from '@/components/feed/useMentionSuggest'
import { prewarmPaymentWatch } from '@/lib/ecash/watchPaymentAddress'
import { pollUntil } from '@/lib/ecash/pollUntil'
import { revealComposer, holdKeyboardRoom, releaseKeyboardRoom } from '@/lib/keyboardReveal'
// Pocket-aware gateway: identical contract to the cashtabPay trio. Pocket
// eligible → local sign + instant broadcast (r.txid feeds the confirm poll);
// otherwise the exact extension/web-tab behavior this file always had.
import { beginPayment, completePayment, completePaymentOptimistic, abortPayment, prewarmPocketSpend } from '@/lib/pocket/payGateway'
import { getPocketSnapshot } from '@/lib/pocket/store'
import { FEED_ACTION } from '@/lib/feedProtocol'
import { canBuildFeedPaymentLocally, buildFeedPaymentLocally } from '@/lib/feed/buildFeedPayment'
import { confirmFeedPostInBackground } from '@/lib/feed/confirmFeedPost'
import { combineForumContent, FORUM_TITLE_MAX } from '@/lib/forumPost'
import PocketWaitHint from '@/components/pocket/PocketWaitHint'
import Avatar from '@/components/Avatar'

// Top-of-feed placeholders: posting here costs real XEC, so the prompts lean
// into "make it worth it" and the proof-of-writing name instead of a generic
// "what's happening?". One is picked at random per mount (see below) for a
// living-terminal feel. Reply/quote/poll composers keep their own contextual
// placeholders — this set is only the main composer's fallback.
const FEED_PLACEHOLDERS = [
  'Say something worth paying for…',
  'Prove it in writing…',
  'What’s worth writing?',
  'Pay it forward…',
  'Your words don’t go on-chain, but their proof does…',
  'Payments for likes, unlocks, replies, and reposts go 94% to the original poster…',
]

/**
 * Compose + pay flow for a feed post, reply, or quote. Shared by the top-of-feed
 * composer (action="post"), inline reply composers (action="reply"), and the
 * quote composer (action="quote", with quotedTxid + quotedPost for the preview).
 *
 * Flow: type → POST /api/feed/prepare (returns BIP21 + Cashtab link) → user pays
 * in Cashtab → we poll POST /api/feed/confirm until the on-chain payment is
 * detected and the post is recorded, then call onPosted(post).
 */
export default function ComposeBox({
  action = 'post',
  parentTxid = null,
  quotedTxid = null,
  quotedPost = null,
  // When set, a top-level post/quote made here is tagged to this forum (recorded
  // on the feed_posts row by /api/feed/confirm). Replies derive their forum from
  // the parent server-side, so this only matters for top-level composes.
  forumId = null,
  // Reddit-style forum post: show a Title field above the body and send the two
  // combined as `title \n\n body` (the whole blob is what's hashed + priced).
  // Title required, body optional.
  withTitle = false,
  onPosted,
  onCancel,
  compact = false,
  autoFocus = false,
  placeholder,
  initialContent = '',
  // Opt-in: show the post OPTIMISTICALLY the moment the payment broadcasts, before
  // the server records it. Enabled for the top-of-feed composer AND inline
  // reply/quote boxes — those unmount when they close, but the optimistic path
  // hands recording to confirmFeedPostInBackground (a DETACHED poll that survives
  // the unmount), so the reply/quote still records. Only fires when a txid is in
  // hand at broadcast (Pocket or the Cashtab extension); the web-tab path has no
  // txid until the chain shows it, so it stays on the in-component confirm poll.
  allowOptimistic = false,
  // Onboarding (Piece 4): a brand-new, unfunded account can't cover the 100-XEC
  // floor yet. When they start typing, nudge them to the "Claim starter XEC" card
  // instead of letting them hit an insufficient-funds wall in Cashtab.
  needsStarterXec = false,
}) {
  const [content, setContent] = useState(initialContent)
  // Forum-post title (withTitle only). The body stays in `content`; what gets
  // sent/hashed/priced is the two combined into `title \n\n body`.
  const [title, setTitle] = useState('')
  // Rotating main-composer placeholder. Seed with a STABLE default so SSR and the
  // first client render agree (no hydration mismatch), then pick a random line on
  // mount. Placeholders only show on an empty field, so the swap is invisible.
  const [feedPlaceholder, setFeedPlaceholder] = useState(FEED_PLACEHOLDERS[0])
  useEffect(() => {
    setFeedPlaceholder(FEED_PLACEHOLDERS[Math.floor(Math.random() * FEED_PLACEHOLDERS.length)])
  }, [])
  // Warm the pocket signer the moment this composer opens (chunk load + UTXO
  // sync), so the eventual Post click is broadcast-only. A post/quote builds its
  // payment client-side and skips the /prepare hop the click warm-up used to
  // overlap — so without this the sync would land ON the click. A freshly-opened
  // quote/reply composer is exactly the cold case this covers; no-op when the
  // viewer has no spendable pocket.
  useEffect(() => {
    prewarmPocketSpend()
  }, [])
  const [phase, setPhase] = useState('compose') // 'compose' | 'paying'
  const [intent, setIntent] = useState(null)
  // True while a POCKET payment carries this compose: the paying screen is a
  // compact "posting…" (no Cashtab instructions), and — when allowOptimistic — the
  // post is shown the instant the pocket broadcasts. Cashtab / a pocket failure
  // flip it false so the approve + manual panel shows.
  const [payViaPocket, setPayViaPocket] = useState(false)
  // Poll composer (top-level posts only). pollRef snapshots the payload at pay
  // time so the confirm poll-loop reads a stable value, not a live closure.
  const [pollMode, setPollMode] = useState(false)
  const [pollOptions, setPollOptions] = useState(['', ''])
  const [pollEligibility, setPollEligibility] = useState('account')
  const pollRef = useRef(null)
  const composerId = useId()
  const [statusMsg, setStatusMsg] = useState('Waiting for payment…')
  const [notice, setNotice] = useState('')
  const [txidInput, setTxidInput] = useState('')
  const [submitting, setSubmitting] = useState(false)
  // Attached pictures (uploaded + safety-checked as they're picked). A refused or
  // failed one drops out of the row and its reason shows in the notice line.
  const images = useComposerImages({ onError: setNotice })
  const fileInputRef = useRef(null)
  // Synchronous re-entrancy lock. `submitting` is React state — it flips a render
  // later, so a fast double-tap (or Enter+click) can fire startPayment TWICE
  // before the button disables, and the pocket's serialize mutex then builds the
  // second tx on the first's change: TWO broadcasts, a double charge. A ref flips
  // NOW, so the second call is refused in the same tick. Held for the whole
  // payment lifecycle; released only when we're back to a fresh composer.
  const submitLockRef = useRef(false)
  const textareaRef = useRef(null)
  // A zero-height sentinel at the very bottom of the composer (below the Pay
  // button row). We scroll THIS into view — not the textarea — when the keyboard
  // opens, so the Pay button is never left hidden under it. Centering the textarea
  // (what this used to do) left the button, which sits below the textarea and the
  // quoted embed, below the fold on an inline reply/quote composer.
  const composerBottomRef = useRef(null)
  // Composer height (top of the text to the sentinel) as of the last keystroke, so
  // we can tell a letter that made the box taller from one that didn't.
  const composerHeightRef = useRef(null)

  // What actually goes on chain: for a forum post, title + body combined; else
  // just the body. Priced + hashed + sent as one blob.
  const titleClean = title.trim()
  // Trim leading/trailing whitespace off the body before it's priced, hashed, and
  // stored — trailing blank lines are never meaningful and, under the feed's
  // pre-wrap rendering, show up as dead space at the bottom of the post. (Forum
  // posts route through combineForumContent, which already trims; this covers the
  // plain post/reply/quote path.) Also blocks a whitespace-only post from pricing
  // as non-empty. The live textarea keeps the raw value — only the OUTGOING content
  // is trimmed.
  const bodyClean = content.trim()
  // Pictures ride as [image:<hash>] markers after the text (lib/feedImages), so
  // they're priced, hashed on chain and stored with it. Not on a poll.
  const pollOn = action === 'post' && !withTitle && pollMode
  const bodyWithImages = withImageMarkers(bodyClean, pollOn ? [] : images.readyHashes)
  const outgoingContent = withTitle ? combineForumContent(titleClean, bodyWithImages) : bodyWithImages

  // Polls are top-level posts only. Need 2+ non-empty options to be valid.
  const pollAllowed = action === 'post' && !withTitle
  const pollActive = pollAllowed && pollMode
  const pollCleanOptions = pollOptions.map((o) => o.trim()).filter(Boolean)
  // A poll's choices are billed on top of the question. Normalize them the SAME
  // way the server will (collapse/trim/dedupe/clamp) so the amount shown here
  // equals what /prepare builds and /confirm verifies.
  const pollPricingOptions = pollActive
    ? normalizePoll({ options: pollCleanOptions.map((text) => ({ text })) })?.options ?? undefined
    : undefined

  const priced = priceFeedPost(outgoingContent, { action, pollOptions: pollPricingOptions })
  const chars = priced.chars
  const overCap = chars > FEED_MAX_CHARS
  const titleValid = !withTitle || titleClean.length > 0
  const pollValid = !pollActive || pollCleanOptions.length >= 2
  // Wait for every picked picture to finish uploading before paying.
  const canSubmit = priced.ok && pollValid && titleValid && !submitting && !images.uploading
  // The Pay control starts as a plain icon-only square; once the post is actually
  // submittable it lights up, widens, and reveals the amount. Gating on canSubmit
  // (not just "has any text") avoids the confusing state where it shows "Pay N
  // XEC" but is disabled — e.g. a forum post whose title is still empty, or a post
  // over the character cap.
  const payActive = canSubmit

  const setOption = (i, val) =>
    setPollOptions((prev) => prev.map((o, idx) => (idx === i ? val : o)))
  const addOption = () =>
    setPollOptions((prev) => (prev.length < 4 ? [...prev, ''] : prev))
  const removeOption = (i) =>
    setPollOptions((prev) => (prev.length > 2 ? prev.filter((_, idx) => idx !== i) : prev))

  useEffect(() => {
    if (!autoFocus) return
    const el = textareaRef.current
    el?.focus()
    // Belt-and-suspenders for the visualViewport resize handler below: if the
    // keyboard is ALREADY open (switching straight from one inline reply to
    // another further down the feed), no resize event fires to trigger that
    // handler, so this covers the first-mount case directly. Scroll the composer's
    // BOTTOM into view (not the textarea's center) so the Pay button lands above
    // the keyboard — centering the textarea left the button below the fold.
    requestAnimationFrame(() => {
      revealComposer(el, composerBottomRef.current, { smooth: true })
    })
  }, [autoFocus])

  // Auto-grow the composer to fit what you're typing (up to a cap, then scroll),
  // so long posts stay readable while composing. Runs on every content change,
  // including the initial prefill and the reset-to-empty after a successful post.
  const autosize = useCallback(() => {
    const el = textareaRef.current
    if (!el) return
    // Cap the growth to what actually FITS on screen. The mobile keyboard shrinks
    // the visual viewport, so a flat 360px cap could make the box taller than the
    // visible area — the caret (and everything you were just typing) ended up
    // hidden under the keyboard, with no way to scroll it back into view. Sizing
    // off visualViewport keeps the box inside the visible strip, so it scrolls its
    // own content instead and the caret stays put. Desktop is unchanged: a tall
    // window still resolves to the same 360px ceiling.
    const vh =
      (typeof window !== 'undefined' && window.visualViewport?.height) ||
      (typeof window !== 'undefined' ? window.innerHeight : 0)
    const cap = vh ? Math.max(96, Math.min(360, Math.round(vh * 0.4))) : 360
    el.style.maxHeight = `${cap}px`
    // Measuring needs a momentary collapse to 'auto'. Hold the wrapper at its
    // current height meanwhile, so the PAGE doesn't get shorter and taller again on
    // every keystroke — near the end of a page that alone makes it jump.
    const wrap = el.parentElement
    if (wrap) wrap.style.minHeight = `${wrap.offsetHeight}px`
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, cap)}px`
    if (wrap) wrap.style.minHeight = ''
  }, [])

  useEffect(() => {
    autosize()
    // As the box grows while typing, the Pay button (just below this sentinel) can
    // drift back under the keyboard. Re-reveal it — but ONLY on a keystroke that
    // actually made the composer taller. Checking "is it below the visible area?"
    // alone isn't enough: on iOS 26 the keyboard's floating buttons overlap the Pay
    // row, so that was true on every letter and the screen jumped on every letter.
    const el = textareaRef.current
    const bottom = composerBottomRef.current?.getBoundingClientRect().bottom
    if (!el || bottom == null) return
    const height = bottom - el.getBoundingClientRect().top
    const grew = composerHeightRef.current != null && height > composerHeightRef.current + 1
    composerHeightRef.current = height
    const vv = window.visualViewport
    if (grew && vv && document.activeElement === el && bottom > vv.offsetTop + vv.height - 4) {
      revealComposer(el, composerBottomRef.current)
    }
  }, [content, autosize])

  // The keyboard opening/closing resizes the visual viewport — re-cap for the new
  // space, and keep a focused composer in view so it isn't left under the keyboard.
  // We scroll the composer's BOTTOM sentinel (block:'end'), not the textarea, so
  // the Pay button — which sits below the textarea and the quoted embed — always
  // lands just above the keyboard. The caret (at the bottom of the capped textarea,
  // right above the button) stays visible too. Centering the textarea instead left
  // the button hidden under the keyboard on an inline reply/quote composer.
  useEffect(() => {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null
    if (!vv) return
    let prevHeight = vv.height
    let settleTimer = null
    const onViewportChange = () => {
      autosize()
      const next = vv.height
      // Only pull the composer into view when the viewport genuinely SHRANK — a
      // real keyboard opening drops the visual viewport by hundreds of px. Firing
      // the scroll on every resize was a feedback loop: the smooth scroll (and the
      // textarea auto-growing as you type) moves the page, the mobile URL bar
      // hides/shows and a desktop scrollbar appears/disappears in response, each of
      // those re-fires `resize`, and we scrolled again — so the whole screen
      // juddered up and down, worse the more you typed (a taller box = a bigger
      // recenter each pass). A ~120px floor ignores that chrome jitter and the
      // keyboard closing (a grow), leaving only the one keyboard-open scroll.
      const shrankForKeyboard = next < prevHeight - 120
      const grewBack = next > prevHeight + 120
      prevHeight = next
      // Keyboard put away (iOS's hide-keyboard button doesn't blur the text box).
      if (grewBack) releaseKeyboardRoom(composerId)
      if (shrankForKeyboard && document.activeElement === textareaRef.current) {
        holdKeyboardRoom(composerId)
        // Let the keyboard's own scroll-to-caret finish first, then top it up.
        clearTimeout(settleTimer)
        settleTimer = setTimeout(
          () => revealComposer(textareaRef.current, composerBottomRef.current, { smooth: true }),
          150,
        )
      }
    }
    vv.addEventListener('resize', onViewportChange)
    return () => {
      clearTimeout(settleTimer)
      vv.removeEventListener('resize', onViewportChange)
    }
  }, [autosize, composerId])

  // Paying swaps the text box out without a blur, and closing unmounts it: hand the
  // spare room back either way.
  useEffect(() => {
    if (phase !== 'compose') releaseKeyboardRoom(composerId)
    return () => releaseKeyboardRoom(composerId)
  }, [phase, composerId])

  // Insert an emoji at the textarea caret (replacing any selection), then put
  // the caret right after it and refocus — so picking an emoji feels like typing
  // one, mid-sentence, rather than always appending at the end.
  const insertEmoji = useCallback((emoji) => {
    const el = textareaRef.current
    setContent((prev) => {
      const start = el?.selectionStart ?? prev.length
      const end = el?.selectionEnd ?? prev.length
      const next = prev.slice(0, start) + emoji + prev.slice(end)
      if (el) {
        const pos = start + emoji.length
        requestAnimationFrame(() => {
          el.focus()
          try { el.setSelectionRange(pos, pos) } catch { /* noop */ }
        })
      }
      return next
    })
  }, [])

  // @handle autocomplete: type "@" + letters, pick from who matches. Applies
  // its pick the same way insertEmoji does — replace the span, refocus, put the
  // caret right after it — so it feels like an ordinary part of typing.
  const mention = useMentionSuggest(textareaRef, {
    onSelect: useCallback((next, pos) => {
      setContent(next)
      requestAnimationFrame(() => {
        const el = textareaRef.current
        el?.focus()
        try { el?.setSelectionRange(pos, pos) } catch { /* noop */ }
      })
    }, []),
  })

  const resetToCompose = useCallback(() => {
    // Back to a fresh composer → release the re-entrancy lock so the NEXT post
    // can start (a fresh draft is a fresh, legitimate payment).
    submitLockRef.current = false
    setPhase('compose')
    setIntent(null)
    setPayViaPocket(false)
    setNotice('')
    setTxidInput('')
    setStatusMsg('Waiting for payment…')
  }, [])

  // Shared success handler for the poll + manual-verify paths. Hands the new
  // post up and clears the composer. Where the viewer lands is the parent's call,
  // not ours: on the feed a post/quote is prepended to the top and the reply
  // nests under its parent (both stay on the page); only the thread-page composer
  // navigates, since a quote made there has nowhere on that page to appear.
  const handlePosted = useCallback(
    (post) => {
      onPosted?.(
        action === 'quote' && quotedPost ? { ...post, quoted: quotedPost } : post,
      )
      setContent('')
      setTitle('')
      images.clear()
      setPollMode(false)
      setPollOptions(['', ''])
      setPollEligibility('account')
      pollRef.current = null
      resetToCompose()
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('sessionChanged'))
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- images.clear is stable
    [action, quotedPost, onPosted, resetToCompose, images.clear],
  )

  const startPayment = useCallback(async () => {
    if (!priced.ok || !pollValid) return
    // Refuse a second concurrent start (double-tap / Enter+click) SYNCHRONOUSLY —
    // before any state update or await — so a payment can never be built+broadcast
    // twice. Released by resetToCompose (success/cancel) or the catch below.
    if (submitLockRef.current) return
    submitLockRef.current = true
    // Snapshot the poll now so the confirm poll-loop records exactly what was
    // composed, even though the compose inputs are unmounted during 'paying'.
    pollRef.current = pollActive
      ? {
          eligibility: pollEligibility,
          options: pollCleanOptions.map((text) => ({ text })),
        }
      : null
    setSubmitting(true)
    setNotice('')
    // Warm the shared Chronik ws now (before /prepare + Cashtab approval) so the
    // payment-address subscription is live the moment the payment lands.
    prewarmPaymentWatch()
    // Decide pocket-vs-Cashtab AT the click gesture (never both). Pocket
    // eligible → opens nothing at all; extension → in-page popup; else
    // pre-opens about:blank so the deep link survives popup blockers once
    // /prepare returns. The client prices the post itself (priceFeedPost), so
    // eligibility is decidable synchronously.
    const handle = beginPayment({
      kind: pollActive ? 'feed-poll' : `feed-${action}`,
      amountXec: priced.costXec,
    })
    setPayViaPocket(handle.mode === 'pocket')
    try {
      // A post or quote pays 100% to the fixed platform address, so build the
      // payment RIGHT HERE — no /api/feed/prepare round trip (a cold-start-prone
      // serverless hop). Replies + polls still prepare on the server (a reply
      // pays another user, whose live payout only the server can resolve). Either
      // way /api/feed/confirm re-derives + verifies everything on-chain, so this
      // is pure latency. A local build that can't run (platform address not
      // exposed, unpriceable, bad quoted txid) falls back to /prepare unchanged.
      let data = canBuildFeedPaymentLocally(action, { poll: pollActive })
        ? buildFeedPaymentLocally({ action, content: outgoingContent, quotedTxid })
        : null
      if (data && !data.ok) data = null
      if (!data) {
        const res = await fetch('/api/feed/prepare', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          // pollRef (snapshotted above) rides along so /prepare bills the poll's
          // choices — the built amount must include them or confirm's floor fails.
          body: JSON.stringify({ content: outgoingContent, action, parentTxid, quotedTxid, forumId, poll: pollRef.current }),
        })
        data = await res.json()
        if (!res.ok || !data.ok) {
          abortPayment(handle)
          setNotice(data.error || 'Could not start the payment. Try again.')
          return
        }
      }
      // The optimistic post row we drop into the feed — a full post shape keyed by
      // the real txid, rendered from the pocket byline the store supplies.
      const makeOptimisticPost = (txid, snap) => ({
        txid,
        action:
          action === 'reply'
            ? FEED_ACTION.REPLY
            : action === 'quote'
              ? FEED_ACTION.QUOTE
              : FEED_ACTION.POST,
        parent_txid: parentTxid ?? null,
        quoted_txid: quotedTxid ?? null,
        forumId: forumId ?? null,
        title: withTitle ? titleClean : null,
        // Show the same trimmed body that gets stored, so the optimistic row
        // matches the post after it reloads (no trailing blank lines flashing).
        // Pictures included — they show the moment the post does.
        content: bodyWithImages,
        content_hash: null,
        author_account_id: snap.accountId ?? null,
        author_identity: snap.identity ?? null,
        displayIdentity: snap.identity ?? null,
        displayColor: snap.handleColor ?? null,
        displayAvatar: snap.avatar ?? null,
        payer_address: snap.primaryAddress ?? null,
        payout_address: snap.primaryAddress ?? null,
        amount_sats: null,
        created_at: new Date().toISOString(),
        deleted: false,
        deleted_at: null,
        reply_count: 0,
        like_count: 0,
        repost_count: 0,
        quote_count: 0,
        card_kind: null,
        card_meta: null,
        image_url: null,
        quoted: action === 'quote' && quotedPost ? quotedPost : null,
        parent: null,
        linkedPost: null,
        articleCard: null,
        likedByViewer: false,
        repostedByViewer: false,
        optimistic: true,
      })
      // Record server-side in the background (a DETACHED poll that survives the
      // composer being dismissed) AND show the post — handlePosted also clears the
      // draft + poll state and resets to the empty composer.
      const recordAndShow = (txid, snap) => {
        confirmFeedPostInBackground({
          txid,
          content: outgoingContent,
          action,
          parentTxid,
          quotedTxid,
          forumId,
          poll: pollRef.current,
          preparedAt: data.preparedAt,
          payAddress: data.payAddress,
        })
        handlePosted(makeOptimisticPost(txid, snap))
      }

      const snap0 = getPocketSnapshot()
      // Only optimistic where the caller opted in, only for a plain post (polls keep
      // the classic flow), and only with a byline to render (the pocket supplies it).
      const canShowOptimistic = allowOptimistic && !pollActive && (snap0.identity || snap0.primaryAddress)
      const payArgs = { bip21: data.bip21Url, cashtabUrl: data.cashtabUrl }

      if (handle.mode === 'pocket' && canShowOptimistic) {
        // INSTANT: the pocket signs locally, so the real txid exists the moment the
        // tx is built — show the post then, and let the broadcast finish in the
        // background. No network round-trip blocks the feel of posting.
        void completePaymentOptimistic(handle, payArgs).then((r) => {
          if (r.ok && r.txid) {
            recordAndShow(r.txid, snap0)
            // Rare: the background broadcast failed. The post was never recorded, so
            // it self-heals on the next refresh — surface it so the user can retry.
            r.broadcast?.then((bc) => {
              if (bc && !bc.ok) setNotice(bc.error || 'Your post didn’t broadcast — please try again.')
            })
          } else if (r.reason === 'denied') {
            resetToCompose()
            setNotice('Payment cancelled — your draft is safe.')
          } else if (r.reason === 'pocket_error') {
            setPayViaPocket(false)
            setNotice(r.message || 'Pocket couldn’t send — use the Cashtab link below.')
          }
        })
        setIntent(data)
        setPhase('paying')
        return
      }

      // Cashtab (extension/tab) or non-optimistic: show once the payment actually
      // broadcasts. The extension returns a txid on approval (optimistic); the web
      // tab resolves with no txid and stays on the poll until the chain shows it.
      void completePayment(handle, payArgs).then((r) => {
        if (r.ok && r.txid) {
          setStatusMsg('Posting…')
          setIntent((prev) => (prev ? { ...prev, knownTxid: r.txid } : prev))
          const snap = getPocketSnapshot()
          if (allowOptimistic && !pollActive && (snap.identity || snap.primaryAddress)) {
            recordAndShow(r.txid, snap)
          }
        } else if (!r.ok && r.reason === 'denied') {
          resetToCompose()
          setNotice('Payment cancelled — your draft is safe.')
        } else if (!r.ok && r.reason === 'pocket_error') {
          // Pocket couldn't send — reveal the approve/manual panel so Cashtab can
          // still complete it.
          setPayViaPocket(false)
          setNotice(r.message || 'Pocket couldn’t send — use the Cashtab link below.')
        }
      })
      setIntent(data)
      setPhase('paying')
    } catch {
      abortPayment(handle)
      setNotice('Network hiccup — try again.')
      // Nothing broadcast — release the lock so the user can retry from the
      // still-open composer.
      submitLockRef.current = false
    } finally {
      setSubmitting(false)
    }
  }, [content, bodyClean, bodyWithImages, outgoingContent, titleClean, withTitle, action, parentTxid, quotedTxid, forumId, quotedPost, priced.ok, priced.costXec, pollActive, pollEligibility, pollOptions, pollValid, resetToCompose, allowOptimistic, handlePosted])

  // Poll for the on-chain payment while paying (Cashtab + non-optimistic pocket;
  // the optimistic path hands recording to confirmFeedPostInBackground instead).
  // The shared pollUntil owns the interval, the ws nudge, the 429 backoff, and
  // the lifetime cap. The ws THREADS its txid into confirm (wsThreadsTxid) so the
  // server does a single-tx verify (verifyFeedTxid) instead of scanning the busy
  // platform address's recent history — a cross-fired txid just misses on the
  // content hash and polling continues. Server still verifies + gates.
  useEffect(() => {
    if (phase !== 'paying' || !intent) return undefined
    return pollUntil(
      async (wsTxid) => {
        // A pocket-paid post knows its txid up front (intent.knownTxid); the ws
        // nudge supplies it for the web-tab path. Either way a known txid means a
        // single-tx verify, recorded on the first request with no address scan.
        const knownTxid = wsTxid ?? intent.knownTxid
        const res = await fetch('/api/feed/confirm', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            content: outgoingContent,
            action,
            parentTxid,
            quotedTxid,
            forumId,
            poll: pollRef.current,
            since: intent.preparedAt,
            ...(knownTxid ? { txid: knownTxid } : {}),
          }),
        })
        if (res.status === 429) return { backoff: true }
        const data = await res.json()
        if (data.status === 'posted' && data.post) {
          // The confirm route returns the bare inserted row with no `quoted`
          // preview, so handlePosted attaches the one we already have to avoid a
          // transient "Quoted post unavailable." until the next server render.
          handlePosted(data.post)
          return { done: true }
        }
        if (!res.ok) setNotice(data.error || 'Verification failed.')
        return undefined
      },
      {
        onWsAddress: intent.payAddress,
        wsThreadsTxid: true,
        maxLifetimeMs: 120_000,
        onLifetimeExpired: () =>
          setNotice('Still confirming — refresh in a moment if your post doesn’t appear.'),
      },
    )
  }, [phase, intent, outgoingContent, action, parentTxid, quotedTxid, forumId, handlePosted])

  const verifyManual = useCallback(async () => {
    const t = txidInput.trim()
    if (!/^[0-9a-f]{64}$/i.test(t)) {
      setNotice('Enter a valid 64-character transaction ID.')
      return
    }
    setNotice('Checking that transaction…')
    try {
      const res = await fetch('/api/feed/confirm', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ content: outgoingContent, action, parentTxid, quotedTxid, forumId, poll: pollRef.current, txid: t }),
      })
      const data = await res.json()
      if (data.status === 'posted' && data.post) {
        handlePosted(data.post)
      } else if (data.status === 'awaiting_payment') {
        setNotice("That transaction doesn't match this post yet.")
      } else {
        setNotice(data.error || 'Could not verify that transaction.')
      }
    } catch {
      setNotice('Network hiccup — try again.')
    }
  }, [txidInput, outgoingContent, action, parentTxid, quotedTxid, forumId, handlePosted])

  const isReply = action === 'reply'
  const isQuote = action === 'quote'
  const noun = isReply ? 'reply' : isQuote ? 'quote' : 'post'

  if (phase === 'paying' && intent) {
    // Pocket paid locally — no Cashtab, nothing to confirm in a wallet. A compact
    // "posting…" (the optimistic post, when enabled, is already showing above).
    if (payViaPocket) {
      return (
        <div className="panel pay posting">
          <p className="poll">Posting your {noun}…</p>
          {notice ? <p className="notice">{notice}</p> : null}
        </div>
      )
    }
    return (
      <div className="panel pay">
        <p className="payhead">
          Cashtab opened for <strong>{intent.amountXec} XEC</strong>. Confirm the {noun} there.
        </p>
        <p className="poll">{statusMsg}</p>
        <PocketWaitHint />

        <details className="manual">
          <summary>Cashtab didn&apos;t open, or already paid?</summary>
          <div style={{ textAlign: 'center', margin: '12px 0 0' }}>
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

        <div style={{ marginTop: '16px' }}>
          <button type="button" onClick={() => resetToCompose()} className="linkbtn">
            Cancel
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className={`panel compose${compact ? ' compact' : ''}`}>
      {withTitle ? (
        <input
          className="composetitle"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Title"
          maxLength={FORUM_TITLE_MAX}
          aria-label="Post title"
        />
      ) : null}
      <div className="composetextwrap">
        <textarea
          ref={textareaRef}
          value={content}
          onChange={(e) => {
            setContent(e.target.value)
            // Recompute the @mention context from WITHIN this same React
            // handler (not a separate DOM listener) — see useMentionSuggest's
            // header comment for why that matters: a plain addEventListener
            // here raced React's own controlled-value update and could
            // silently revert the very character just typed.
            mention.recompute()
          }}
          onKeyDown={mention.onKeyDown}
          onKeyUp={mention.recompute}
          onClick={mention.recompute}
          onPaste={(e) => {
            // A pasted picture (a screenshot, "Copy image", a copied photo
            // file) attaches like one picked with the 🖼 button. Pastes with
            // no picture in them go into the text as usual. Not in polls,
            // which can't carry pictures.
            if (pollActive) return
            const files = imageFilesFrom(e.clipboardData)
            if (files.length === 0) return
            e.preventDefault()
            images.addFiles(files)
          }}
          // Tells the mobile bottom nav bar to get out of the way while typing
          // (see BottomNav.js) — the keyboard's visualViewport resize only
          // scrolls the TEXTAREA into view, not the Cancel/Pay row below it, so
          // the fixed bar could end up sitting right on top of those buttons.
          onFocus={() => {
            // Refresh the pocket signer on focus too (not just on open): the
            // always-mounted main composer warmed at page load, which may be well
            // past the sync's freshness window by the time you actually type. A
            // focus re-warm keeps the coming Post click broadcast-only.
            prewarmPocketSpend()
            // Moving here from another reply box: the keyboard is already up, so no
            // viewport resize will come to do this.
            const vv = window.visualViewport
            if (vv && window.innerHeight - vv.height > 120) holdKeyboardRoom(composerId)
            window.dispatchEvent(new Event('pow:composer-focus'))
          }}
          onBlur={() => {
            releaseKeyboardRoom(composerId)
            window.dispatchEvent(new Event('pow:composer-blur'))
          }}
          rows={isReply ? 2 : 3}
          placeholder={
            withTitle
              ? 'Text (optional)…'
              : placeholder ||
                (isReply
                  ? 'Post your reply…'
                  : isQuote
                    ? 'Add a comment…'
                    : pollActive
                      ? 'Ask a question…'
                      : feedPlaceholder)
          }
        />
        {mention.open ? (
          <ul
            className="mentionsuggest"
            role="listbox"
            style={{ top: mention.coords.top, left: mention.coords.left }}
          >
            {mention.items.map((it, i) => (
              <li key={it.handle}>
                <button
                  type="button"
                  className={`mentionsuggest-item${i === mention.activeIndex ? ' active' : ''}`}
                  role="option"
                  aria-selected={i === mention.activeIndex}
                  // mousedown-preventDefault keeps the textarea's selection/caret
                  // intact through the click, same trick EmojiPicker uses — else
                  // the blur-before-click would collapse the active mention range.
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => mention.setActiveIndex(i)}
                  onClick={() => mention.select(it.handle)}
                >
                  <span
                    className="mentionsuggest-handle"
                    style={it.color ? { '--hc': it.color } : undefined}
                  >
                    <Avatar picture={it.avatar} enlarge={false} size={26} gap={8} />@{it.handle}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {images.items.length > 0 && !pollOn ? (
        <div className="composeimgs">
          {images.items.map((it) => (
            <div key={it.id} className={`composeimg${it.status === 'uploading' ? ' busy' : ''}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={it.previewUrl} alt="" />
              {it.status === 'uploading' ? <span className="composeimg-state">checking…</span> : null}
              <button
                type="button"
                className="composeimg-x"
                onClick={() => images.remove(it.id)}
                aria-label="Remove picture"
              >
                ×
              </button>
            </div>
          ))}
        </div>
      ) : null}
      {isQuote ? <QuotedEmbed post={quotedPost} interactive={false} /> : null}

      {pollActive ? (
        <div className="pollcompose">
          {pollOptions.map((opt, i) => (
            <div className="pollcompose-row" key={i}>
              <input
                className="pollcompose-input"
                value={opt}
                onChange={(e) => setOption(i, e.target.value)}
                placeholder={`Option ${i + 1}`}
                maxLength={80}
              />
              {pollOptions.length > 2 ? (
                <button
                  type="button"
                  className="pollcompose-x"
                  onClick={() => removeOption(i)}
                  aria-label={`Remove option ${i + 1}`}
                >
                  ×
                </button>
              ) : null}
            </div>
          ))}
          {pollOptions.length < 4 ? (
            <button type="button" className="pollcompose-add" onClick={addOption}>
              + Add option
            </button>
          ) : null}
          <div className="pollcompose-elig">
            <span className="pollcompose-elig-label">Who can vote</span>
            <label className={pollEligibility === 'account' ? 'on' : ''}>
              <input
                type="radio"
                name={`elig-${composerId}`}
                checked={pollEligibility === 'account'}
                onChange={() => setPollEligibility('account')}
              />
              Anyone logged in
            </label>
            <label className={pollEligibility === 'handle' ? 'on' : ''}>
              <input
                type="radio"
                name={`elig-${composerId}`}
                checked={pollEligibility === 'handle'}
                onChange={() => setPollEligibility('handle')}
              />
              Handle-holders only
            </label>
          </div>
        </div>
      ) : null}

      <div className="composebar">
        <div className="barleft">
          <EmojiPicker onPick={insertEmoji} />
          {!pollActive ? (
            <>
              <button
                type="button"
                className="polltoggle"
                onClick={() => fileInputRef.current?.click()}
                disabled={images.full}
                title={
                  images.full
                    ? `Up to ${FEED_IMAGE_MAX} pictures`
                    : `Add pictures, or paste them into the text (up to ${FEED_IMAGE_MAX}, +${FEED_IMAGE_SURCHARGE_XEC.toLocaleString()} XEC each)`
                }
                aria-label="Add pictures"
              >
                🖼
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                multiple
                hidden
                onChange={(e) => {
                  setNotice('')
                  images.addFiles(e.target.files)
                  // Let the same file be picked again after removing it.
                  e.target.value = ''
                }}
              />
            </>
          ) : null}
          {pollAllowed && images.items.length === 0 ? (
            <button
              type="button"
              className={`polltoggle${pollActive ? ' on' : ''}`}
              aria-pressed={pollActive}
              onClick={() => setPollMode((v) => !v)}
              title={pollActive ? 'Remove poll' : 'Add a poll'}
            >
              📊
            </button>
          ) : null}
          {priced.youtube ? (
            <span
              className="count-yt"
              title={`Posting a YouTube embed adds a flat ${FEED_YOUTUBE_SURCHARGE_XEC.toLocaleString()} XEC fee`}
            >
              🎬 +{FEED_YOUTUBE_SURCHARGE_XEC.toLocaleString()}
            </span>
          ) : null}
          {priced.ok && priced.images > 0 ? (
            <span
              className="count-yt"
              title={`Each picture adds ${FEED_IMAGE_SURCHARGE_XEC.toLocaleString()} XEC`}
            >
              🖼 +{(priced.images * FEED_IMAGE_SURCHARGE_XEC).toLocaleString()}
            </span>
          ) : null}
          {priced.xEmbed ? (
            <span
              className="count-yt"
              title={`Embedding an X post adds a flat ${FEED_X_EMBED_SURCHARGE_XEC.toLocaleString()} XEC fee`}
            >
              𝕏 +{FEED_X_EMBED_SURCHARGE_XEC.toLocaleString()}
            </span>
          ) : null}
          {withTitle && titleClean.length === 0 && content.trim().length > 0 ? (
            <span className="composehint">Add a title to post</span>
          ) : null}
          <span className={`count${overCap ? ' over' : ''}`}>
            {chars.toLocaleString('en-US')}/{FEED_MAX_CHARS.toLocaleString('en-US')}
          </span>
        </div>
        <div className="barbtns">
          {(isReply || isQuote) && onCancel ? (
            <button type="button" onClick={onCancel} className="ghost">
              Cancel
            </button>
          ) : null}
          <button
            type="button"
            disabled={!canSubmit}
            onClick={() => void startPayment()}
            className={`paybtn${payActive ? ' active' : ''}`}
            aria-label={priced.ok ? `Pay ${priced.costXec} XEC` : 'Pay'}
          >
            <span aria-hidden className="paybtn-icon">
              <EcashIcon size={15} />
            </span>
            <span className="paybtn-amt">{priced.ok ? `${priced.costXec} XEC` : ''}</span>
          </button>
        </div>
      </div>
      {needsStarterXec && content.trim().length > 0 ? (
        <p className="notice starter-nudge">
          You&rsquo;ll need starter XEC to post —{' '}
          <a
            href="#starter-xec"
            onClick={(e) => {
              e.preventDefault()
              document.getElementById('starter-xec')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
            }}
          >
            get it free
          </a>
          .
        </p>
      ) : null}
      {notice ? <p className="notice">{notice}</p> : null}
      {/* Scroll target: sits below the Pay button so scrolling it to the bottom of
          the visual viewport keeps the button clear of the keyboard. scrollMarginBottom
          leaves a little breathing room above the keyboard's top edge. */}
      <div ref={composerBottomRef} aria-hidden style={{ height: 0, scrollMarginBottom: '12px' }} />
    </div>
  )
}
