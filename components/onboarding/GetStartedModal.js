'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useRouter } from 'next/navigation'
import { CASHTAB_WEB_OFF } from '@/lib/ecash/cashtabWeb'
import { armLoginLaunch, setLoginReturnWindow } from '@/lib/ecash/loginLaunch'
import {
  AUTO_OPEN_PARAM,
  isAndroidInAppBrowser,
  breakOutToChrome,
  onboardingTargetUrl,
} from '@/lib/onboardingBreakout'
import InAppBrowserNotice, { useInAppBrowser } from '@/components/onboarding/InAppBrowserNotice'

// The free Cashtab WEB wallet (no extension, no app) — new wallets can claim
// 42 XEC free, enough to cover the 6-XEC login challenge.
const CASHTAB_URL = 'https://cashtab.com'

// The welcome gift (step 3) is switched on/off live (lib/faucetConfig.ts), so the
// modal asks rather than promising it. One shared fetch per page load; a failure
// reads as "off" and is retried on the next open.
let offerPromise = null
function loadFaucetOffer() {
  if (!offerPromise) {
    offerPromise = fetch('/api/faucet/offer')
      .then((r) => r.json())
      .then((d) => (d?.ok ? d : { open: false }))
      .catch(() => {
        offerPromise = null
        return { open: false }
      })
  }
  return offerPromise
}

/**
 * Where the modal mounts. Never in place: the topbar has a backdrop-filter, which
 * makes it a containing block for fixed children, so the overlay would be clipped
 * to the bar (and, in the hover menu, hide with it). Not <body> either: the theme
 * tokens (and light mode) live on the .pow-feed scope, so outside it the modal
 * falls back to off-palette colors. So: the nearest .pow-feed.
 */
function modalHost(from) {
  return from?.closest('.pow-feed') ?? document.querySelector('.pow-feed') ?? document.body
}

/**
 * The three-step onboarding explainer for a walletless visitor, shown in a modal
 * so they never leave the page. Controlled: `open` + `onClose`. Pieces 1–2 of the
 * onboarding plan (get a wallet → log in → get starter XEC).
 *
 * `offer` ({ open, xec, pow }) decides whether step 3 — the welcome gift — shows.
 * The feed strip passes the server's answer; elsewhere (the topbar) it's left
 * out and fetched when the modal opens.
 */
export function GetStartedModal({ open, onClose, offer: offerProp = null }) {
  const router = useRouter()
  const [fetchedOffer, setFetchedOffer] = useState(null)
  useEffect(() => {
    if (!open || offerProp) return undefined
    let on = true
    loadFaucetOffer().then((o) => {
      if (on) setFetchedOffer(o)
    })
    return () => {
      on = false
    }
  }, [open, offerProp])
  const offer = offerProp ?? fetchedOffer
  // Inside X's (or another app's) built-in browser: say so up front, before a
  // wallet gets made in there, with a link to carry over to Safari/Chrome — it
  // lands with these steps already open (onboardingTargetUrl's ?getstarted=1).
  const inApp = useInAppBrowser()
  // The Cashtab tab this modal's "Get Cashtab" step opened. We can't close or
  // focus it on iOS, but we CAN navigate it — so login redirects it to POW once
  // logged in, and the self-closing payment tab lands on POW, not on Cashtab.
  const cashtabWinRef = useRef(null)

  // Close on Escape.
  useEffect(() => {
    if (!open) return
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, onClose])

  // Open the Cashtab web wallet in a NEW tab, leaving POW in place so the user
  // can come back and tap "Log in". Target MUST be '_blank': a named target is
  // unreliable on iOS (it can navigate the CURRENT tab to Cashtab — POW itself
  // goes away — instead of opening a new one). We keep the returned handle (and
  // its window.opener) so /login can later redirect THIS tab to POW, so the
  // self-closing payment tab lands on a signed-in POW instead of on Cashtab.
  // Reverse-tabnabbing risk is negligible for cashtab.com, the wallet the whole
  // app runs on.
  const openCashtab = useCallback(() => {
    if (typeof window === 'undefined') return
    const w = window.open(CASHTAB_URL, '_blank')
    if (w) cashtabWinRef.current = w
  }, [])

  const onLogin = useCallback(() => {
    // Pre-open the Cashtab payment window inside the tap (foregrounds it on iOS),
    // then head to /login which points it at the challenge once the nonce lands.
    armLoginLaunch()
    // Hand /login the leftover "Get Cashtab" tab so it can send it to POW once
    // login lands — that tab is what the self-closing payment tab drops back to.
    setLoginReturnWindow(cashtabWinRef.current)
    onClose?.()
    router.push('/login')
  }, [onClose, router])

  if (!open) return null

  return (
    <div className="ob-overlay" role="dialog" aria-modal="true" aria-label="Get started" onClick={onClose}>
      <style>{OB_MODAL_CSS}</style>
      <div className="ob-modal" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="ob-x" onClick={onClose} aria-label="Close">×</button>
        <h2 className="ob-title">Get started free</h2>
        {inApp ? <InAppBrowserNotice info={inApp} url={onboardingTargetUrl} /> : null}

        <ol className="ob-steps">
          <li className="ob-step">
            <span className="ob-num" aria-hidden>1</span>
            <div className="ob-body">
              <h3 className="ob-h">Create your eCash wallet</h3>
              <p className="ob-p">
                Cashtab is your key to this platform.{' '}
                {CASHTAB_WEB_OFF ? (
                  <>
                    Its website was hacked, so don&rsquo;t use cashtab.com. Make a new wallet in the
                    Cashtab mobile app or browser extension, save your seed phrase, then come back
                    here for step 2.
                  </>
                ) : (
                  <>
                    It&rsquo;s an open source web wallet, and every new wallet can claim{' '}
                    <strong>42 XEC free</strong>. Make a new wallet, claim its free 42 XEC, save your
                    seed phrase, then come back here for step 2.
                  </>
                )}
              </p>
              {CASHTAB_WEB_OFF ? null : (
                <button type="button" className="ob-btn" onClick={openCashtab}>
                  Get Cashtab →
                </button>
              )}
            </div>
          </li>

          <li className="ob-step">
            <span className="ob-num" aria-hidden>2</span>
            <div className="ob-body">
              <h3 className="ob-h">Log in</h3>
              <p className="ob-p">A tiny 6-XEC payment logs you in!</p>
              <button type="button" className="ob-btn" onClick={onLogin}>
                Log in
              </button>
            </div>
          </li>

          {offer?.open ? (
            <li className="ob-step">
              <span className="ob-num" aria-hidden>3</span>
              <div className="ob-body">
                <h3 className="ob-h">Claim your welcome gift</h3>
                <p className="ob-p">
                  Once you&rsquo;re in, tap <strong>Claim</strong> at the top of the feed to get{' '}
                  <strong>
                    {Number(offer.xec).toLocaleString('en-US')} XEC + {Number(offer.pow).toLocaleString('en-US')} POW
                  </strong>{' '}
                  free — enough to post, react, unlock stories, try one-tap payments with your Pocket,
                  and mint your own @handle. (A limited number of gifts go out each day; if
                  they&rsquo;re gone, the faucet resets at 00:00 UTC.)
                </p>
              </div>
            </li>
          ) : null}
        </ol>
      </div>
    </div>
  )
}

/**
 * A self-contained "Get started" trigger: renders a button (styled by the caller
 * via `className`) that opens the explainer modal. Used in the topbar and the
 * logged-out feed strip — each instance owns its modal state, so only the one
 * that was clicked is open.
 *
 * Android-in-app-browser handling: if POW is running inside another app's WebView
 * (the X app, etc.), tapping "Get started" hands the page to real Chrome (with
 * the onboarding modal flagged to auto-open there) instead of opening the modal
 * in the dead-end WebView. iOS keeps the in-place modal — it has no reliable
 * WebView escape.
 */
export default function GetStartedButton({ className = '', children = 'Get started', onClick, offer = null }) {
  const [open, setOpen] = useState(false)
  const [host, setHost] = useState(null)

  const handleClick = useCallback((e) => {
    setHost(modalHost(e.currentTarget))
    onClick?.() // let a caller close its own menu first
    if (isAndroidInAppBrowser()) {
      breakOutToChrome()
      // If Chrome takes over, this WebView backgrounds and we leave it be. If the
      // host app swallowed the intent, we're still visible after a beat — open the
      // modal here so the tap always does something.
      let handedOff = false
      const onHide = () => {
        if (document.hidden) {
          handedOff = true
          cleanup()
        }
      }
      const cleanup = () => {
        document.removeEventListener('visibilitychange', onHide)
        clearTimeout(timer)
      }
      document.addEventListener('visibilitychange', onHide)
      const timer = setTimeout(() => {
        cleanup()
        if (!handedOff) setOpen(true)
      }, 1500)
      return
    }
    setOpen(true)
  }, [onClick])

  return (
    <>
      <button type="button" className={className} onClick={handleClick}>
        {children}
      </button>
      {open && host
        ? createPortal(<GetStartedModal open onClose={() => setOpen(false)} offer={offer} />, host)
        : null}
    </>
  )
}

/**
 * Pops the onboarding modal on load when the URL carries ?getstarted=1 — set by
 * the Android→Chrome break-out (breakOutToChrome), and usable as a plain deep
 * link too. Mounted ONCE from the topbar (present on every page a break-out can
 * start from), and portaled out of it like every Get started modal (modalHost).
 */
export function OnboardingAutoModal() {
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    if (params.get(AUTO_OPEN_PARAM) !== '1') return
    // Strip the flag so a refresh or a shared URL doesn't reopen the modal.
    params.delete(AUTO_OPEN_PARAM)
    const qs = params.toString()
    window.history.replaceState(
      null,
      '',
      window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash,
    )
    // Legit one-shot sync of UI to an external system (the URL flag): the modal
    // can't open during the initial (SSR-matching) render without a hydration
    // mismatch, so it opens here on mount, exactly once.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOpen(true)
  }, [])

  if (!open || typeof document === 'undefined') return null
  return createPortal(
    <GetStartedModal open onClose={() => setOpen(false)} />,
    modalHost(null),
  )
}

const OB_MODAL_CSS = `
.ob-overlay {
  position: fixed; inset: 0; z-index: 1000;
  display: flex; align-items: center; justify-content: center;
  padding: 20px;
  background: color-mix(in srgb, var(--bg, #000) 78%, transparent);
  backdrop-filter: blur(3px);
}
.ob-modal {
  position: relative;
  width: 100%; max-width: 460px;
  max-height: calc(100vh - 40px); overflow-y: auto;
  /* Left-justified regardless of the alignment of the scope it's mounted in. */
  text-align: left;
  background: var(--panel, #111);
  border: 1px solid var(--line, #333);
  border-radius: 14px;
  padding: 26px 24px 24px;
  box-shadow: 0 20px 60px rgba(0,0,0,0.45);
}
.ob-x {
  position: absolute; top: 10px; right: 12px;
  background: none; border: none; cursor: pointer;
  font-size: 26px; line-height: 1; color: var(--dim, #888);
  padding: 4px 8px;
}
.ob-x:hover { color: var(--text, #fff); }
.ob-title { margin: 0 0 20px; font-size: 22px; font-weight: 700; color: var(--text, #fff); }
.ob-steps { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 18px; }
.ob-step { display: flex; gap: 14px; align-items: flex-start; }
.ob-num {
  flex: 0 0 auto;
  width: 26px; height: 26px; border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  font-size: 13px; font-weight: 700;
  color: var(--bg, #000); background: var(--neon, #7CFF6B);
}
.ob-body { flex: 1 1 auto; min-width: 0; }
.ob-h { margin: 2px 0 4px; font-size: 15px; font-weight: 700; color: var(--text, #fff); }
.ob-p { margin: 0 0 10px; font-size: 13.5px; line-height: 1.5; color: var(--dim, #aaa); }
.ob-p strong { color: var(--text, #fff); }
/* Rectangular, neon-outlined — matches the site's newposts / forum buttons.
   Scoped as .ob-modal .ob-btn so the neon color out-specifies the global
   pow-feed anchor rule (color:inherit), which would otherwise wash the anchor
   variant — Get Cashtab — back to the body text color. */
.ob-modal .ob-btn {
  display: inline-block; cursor: pointer;
  font: inherit; font-size: 12px; font-weight: 700; letter-spacing: .1em; text-transform: uppercase;
  padding: 9px 16px; border-radius: 8px;
  border: 1px solid var(--neon, #7CFF6B);
  background: transparent; color: var(--neon, #7CFF6B);
  text-decoration: none; transition: box-shadow .15s, color .15s;
}
.ob-modal .ob-btn:hover { box-shadow: 0 0 12px rgba(0,255,156,.25); }
`
