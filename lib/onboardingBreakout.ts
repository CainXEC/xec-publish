'use client'
// =============================================================================
//  onboardingBreakout.ts — escape an Android in-app WebView into real Chrome.
//
//  When POW is opened INSIDE another app's in-app browser (the X app, Facebook,
//  Instagram, …), the page runs in a bare Android WebView. That WebView can't
//  run the Cashtab web wallet reliably (no shared login session, popups/redirects
//  behave oddly), so onboarding is a dead end there. On Android we CAN hand the
//  page off to the real Chrome app via an `intent://` URL — landing the visitor
//  in a normal browser session with the onboarding modal already open.
//
//  iOS has no equivalent, reliable way to force Safari, so there we keep the
//  in-place modal — but detect the in-app browser (isIOSInAppBrowser) so login
//  skips its pre-opened tab (a white page in there) and the visitor is told to
//  open the page in Safari, with a copy-link button (InAppBrowserNotice).
// =============================================================================

// The query flag that tells a freshly loaded page to pop the onboarding modal
// open on its own — the caller strips it back off the URL once consumed.
export const AUTO_OPEN_PARAM = 'getstarted'

function isAndroid(): boolean {
  return typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent)
}

/**
 * True only for an Android WebView hosted inside ANOTHER app (X, Facebook,
 * Instagram, …) — not a real browser and not a Chrome Custom Tab. The ";wv"
 * token is the reliable WebView signal; the app-name tokens catch a few hosts
 * that omit it. Standalone Chrome and Custom Tabs (which ARE real Chrome) never
 * match, so they keep the normal in-place modal — no needless break-out.
 */
export function isAndroidInAppBrowser(): boolean {
  if (!isAndroid()) return false
  const ua = navigator.userAgent || ''
  if (/;\s*wv[)\s]/.test(ua)) return true
  return /(FBAN|FBAV|FB_IAB|Instagram|Line\/|Snapchat|Pinterest|Twitter)/i.test(ua)
}

// App WebViews that name themselves in the user agent. iOS in-app browsers also
// give themselves away by DROPPING the "Safari/" token every real iOS browser
// keeps (Safari, Chrome, Firefox, Edge, DuckDuckGo…) — see isIOSInAppBrowser.
const IN_APP_TOKENS =
  /(Twitter|FBAN|FBAV|FB_IAB|Instagram|LinkedInApp|Barcelona|Line\/|Snapchat|Pinterest|musical_ly|BytedanceWebview|TikTok)/i

function isStandaloneWebApp(): boolean {
  if (typeof window === 'undefined') return false
  const nav = window.navigator as Navigator & { standalone?: boolean }
  if (nav.standalone === true) return true
  return typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches
}

/**
 * True for an iPhone/iPad page running inside ANOTHER app's built-in browser
 * (the X app, Instagram, Facebook, …) — a bare WKWebView. There the Login tap's
 * pre-opened blank tab is never pointed at Cashtab (the host app doesn't hand
 * the new window back to the page), so the visitor is left on a WHITE page, and
 * any wallet made in there is stuck inside that app. Real iOS browsers and
 * home-screen web apps never match. Arguments exist for tests.
 */
export function isIOSInAppBrowser(
  ua: string = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '',
  { standalone, touchPoints }: { standalone?: boolean; touchPoints?: number } = {},
): boolean {
  const points = touchPoints ?? (typeof navigator !== 'undefined' ? navigator.maxTouchPoints || 0 : 0)
  // iPadOS asks for desktop pages with a Mac user agent; a touch screen gives it away.
  const isIOS = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && points > 1)
  if (!isIOS) return false
  if (standalone ?? isStandaloneWebApp()) return false
  if (IN_APP_TOKENS.test(ua)) return true
  return !/Safari\//.test(ua)
}

/** Any app's built-in browser, on either phone platform. */
export function isInAppBrowser(): boolean {
  return isAndroidInAppBrowser() || isIOSInAppBrowser()
}

export type InAppBrowserInfo = {
  /** The host app's name when its user agent says it ("X"), else null. */
  host: string | null
  /** The real browser to send people to: "Safari" on iOS, "Chrome" on Android. */
  browser: 'Safari' | 'Chrome'
}

/** The host app's display name from a user agent, or null if it doesn't say. */
export function inAppHostName(ua: string): string | null {
  if (/Twitter/i.test(ua)) return 'X'
  if (/Instagram/i.test(ua)) return 'Instagram'
  if (/Barcelona/i.test(ua)) return 'Threads'
  if (/FBAN|FBAV|FB_IAB/i.test(ua)) return 'Facebook'
  if (/LinkedInApp/i.test(ua)) return 'LinkedIn'
  if (/Snapchat/i.test(ua)) return 'Snapchat'
  if (/musical_ly|BytedanceWebview|TikTok/i.test(ua)) return 'TikTok'
  if (/Line\//.test(ua)) return 'LINE'
  if (/Pinterest/i.test(ua)) return 'Pinterest'
  return null
}

let cachedInfo: InAppBrowserInfo | null | undefined
/** Details for the "open this in Safari" notice, or null in a real browser. */
export function inAppBrowserInfo(): InAppBrowserInfo | null {
  if (typeof navigator === 'undefined') return null
  if (cachedInfo === undefined) {
    const ua = navigator.userAgent || ''
    cachedInfo = isIOSInAppBrowser()
      ? { host: inAppHostName(ua), browser: 'Safari' }
      : isAndroidInAppBrowser()
        ? { host: inAppHostName(ua), browser: 'Chrome' }
        : null
  }
  return cachedInfo
}

/** The current URL, flagged so the target page auto-opens onboarding on load. */
export function onboardingTargetUrl(): string {
  const target = new URL(window.location.href)
  // Drop any existing hash — the intent URL uses its own "#Intent" fragment, and
  // a page hash here would collide with it.
  target.hash = ''
  target.searchParams.set(AUTO_OPEN_PARAM, '1')
  return target.href
}

/**
 * A Chrome `intent://` URL for an https link: opens it in the Chrome app
 * specifically, falling back to the plain https URL (in whatever browser
 * resolves it) if Chrome isn't installed.
 */
function chromeIntentUrl(httpsUrl: string): string {
  const withoutScheme = httpsUrl.replace(/^https?:\/\//, '')
  return (
    `intent://${withoutScheme}#Intent;scheme=https;` +
    'package=com.android.chrome;' +
    `S.browser_fallback_url=${encodeURIComponent(httpsUrl)};end`
  )
}

/**
 * Hand the current page — flagged to auto-open onboarding — to the real Chrome
 * app. Only call after isAndroidInAppBrowser(). If Chrome opens, this WebView
 * goes to the background; if the host app swallows the intent, the caller's
 * fallback timer opens the modal in place instead.
 */
export function breakOutToChrome(): void {
  try {
    window.location.href = chromeIntentUrl(onboardingTargetUrl())
  } catch {
    /* couldn't build/navigate the intent — the caller falls back to the modal */
  }
}
