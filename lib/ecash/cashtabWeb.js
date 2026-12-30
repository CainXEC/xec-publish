// =============================================================================
//  cashtabWeb.js — kill switch for the Cashtab WEB wallet (cashtab.com).
//
//  2026-12-27: attackers published a malicious cashtab.com and stole wallet
//  phrases, so the links were off until Cashtab relaunched the site and its
//  official account said it was live (2026-12-29,
//  https://x.com/CashtabWallet/status/2138047391723053437).
//
//  If it ever happens again, set CASHTAB_WEB_OFF to true. The site then never
//  opens cashtab.com: every attempt shows components/CashtabWebWarning.js
//  instead (its wording names the December 2026 hack, so update that too). The
//  browser extension and mobile app are unaffected either way.
// =============================================================================

export const CASHTAB_WEB_OFF = false

export const CASHTAB_WEB_BLOCKED_EVENT = 'cashtab-web-blocked'

export function isCashtabWebUrl(url) {
  try {
    const host = new URL(String(url)).hostname.toLowerCase()
    return host === 'cashtab.com' || host.endsWith('.cashtab.com')
  } catch {
    return false
  }
}

/** The BIP21 payment string inside a Cashtab send link, or '' for other links. */
export function bip21FromCashtabUrl(url) {
  // Everything after "bip21=" is the payment, including its own "&" params.
  const s = String(url)
  const i = s.indexOf('#/send?bip21=')
  return i === -1 ? '' : s.slice(i + '#/send?bip21='.length)
}

export function warnCashtabWeb(url) {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(CASHTAB_WEB_BLOCKED_EVENT, { detail: { url: String(url) } }))
}

/** Send this tab to `url` from code (a tap on a plain link is caught by
 *  CashtabWebWarning; this isn't). Shows the warning instead for cashtab.com. */
export function openInThisTab(url, go = (u) => window.location.assign(u)) {
  if (CASHTAB_WEB_OFF && isCashtabWebUrl(url)) warnCashtabWeb(url)
  else go(url)
}
