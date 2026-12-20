'use client'

import { useCallback, useState, useSyncExternalStore } from 'react'
import { inAppBrowserInfo } from '@/lib/onboardingBreakout'

// =============================================================================
//  InAppBrowserNotice — "you're in X's built-in browser, open this in Safari".
//
//  Shown at the top of the Get started steps and the /login page when POW is
//  running inside another app's browser (lib/onboardingBreakout). In there the
//  Cashtab login can't open properly, and a wallet created there stays stuck
//  inside that app instead of living in the visitor's real browser. iOS gives a
//  page no reliable way to jump to Safari, so the dependable route is: copy the
//  link, paste it into Safari. (The app's own share / ⋯ menu usually has an
//  "Open in Safari" too.)
// =============================================================================

const noSubscribe = () => () => {}

/**
 * { host, browser } inside an app's built-in browser, else null. Null on the
 * server and during hydration, so server and client render the same markup.
 */
export function useInAppBrowser() {
  return useSyncExternalStore(noSubscribe, inAppBrowserInfo, () => null)
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // Older WebViews: copy through a temporary, selected textarea.
    try {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.setAttribute('readonly', '')
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      ta.setSelectionRange(0, text.length)
      const ok = document.execCommand('copy')
      ta.remove()
      return ok
    } catch {
      return false
    }
  }
}

/**
 * @param {{ info: { host: string|null, browser: string }, url: () => string }} props
 *   `url` builds the link to copy at tap time (the caller decides where Safari
 *   should land — e.g. with the Get started steps already open).
 */
export default function InAppBrowserNotice({ info, url }) {
  const [state, setState] = useState('idle') // 'idle' | 'copied' | 'failed'
  const [shown, setShown] = useState('')

  const onCopy = useCallback(async () => {
    const link = url()
    const ok = await copyText(link)
    setShown(link)
    setState(ok ? 'copied' : 'failed')
  }, [url])

  if (!info) return null
  const where = info.host ? `${info.host}’s built-in browser` : 'this app’s built-in browser'
  const stuck = info.host ? `inside ${info.host}` : 'inside this app'

  return (
    <div className="inapp-note" role="note">
      <style>{CSS}</style>
      <p className="inapp-head">You’re in {where}</p>
      <p className="inapp-p">
        Logging in usually doesn’t work in here, and a wallet made here stays stuck {stuck}. Open this
        page in {info.browser} first: copy the link and paste it into {info.browser}, or use
        the share or ⋯ button and choose “Open in {info.browser}”.
      </p>
      <button type="button" className="inapp-btn" onClick={onCopy}>
        {state === 'copied' ? 'Link copied ✓' : 'Copy link'}
      </button>
      {state === 'copied' ? (
        <p className="inapp-p inapp-after">Now open {info.browser} and paste it into the address bar.</p>
      ) : null}
      {state === 'failed' ? (
        // Clipboard blocked: show the link so it can be selected by hand.
        <input className="inapp-url" readOnly value={shown} onFocus={(e) => e.currentTarget.select()} />
      ) : null}
    </div>
  )
}

// Uses whatever theme tokens the host scope defines (the feed's .pow-feed or the
// login page's .pow-mint) — both name them --neon / --text / --dim / --line.
const CSS = `
.inapp-note {
  margin: 0 0 20px; padding: 14px 16px; text-align: left;
  border: 1px solid color-mix(in srgb, var(--cyan, #3df0ff) 45%, var(--line, #333));
  background: color-mix(in srgb, var(--cyan, #3df0ff) 7%, transparent);
  border-radius: 10px;
}
.inapp-head { margin: 0 0 6px; font-size: 14px; font-weight: 700; color: var(--text, #fff); }
.inapp-p { margin: 0 0 12px; font-size: 13px; line-height: 1.5; color: var(--dim, #aaa); }
.inapp-after { margin: 10px 0 0; color: var(--text, #fff); }
.inapp-note .inapp-btn {
  display: inline-block; cursor: pointer;
  font: inherit; font-size: 12px; font-weight: 700; letter-spacing: .1em; text-transform: uppercase;
  padding: 9px 16px; border-radius: 8px;
  border: 1px solid var(--cyan, #3df0ff);
  background: transparent; color: var(--cyan, #3df0ff);
}
.inapp-url {
  display: block; width: 100%; box-sizing: border-box; margin: 10px 0 0; padding: 8px 10px;
  font: inherit; font-size: 12px; color: var(--text, #fff);
  background: transparent; border: 1px solid var(--line, #333); border-radius: 8px;
}
`
