// =============================================================================
//  outboundLinks.js — links from ARTICLES to sites that aren't on the trusted
//  list (EXTERNAL_LINK_DOMAINS in lib/contentLinks). Shared by the editor, the
//  publish transform, the read-time sanitizer and the /out page.
//
//  The reader is never sent straight there: the link opens /out ("You're leaving
//  Proof of Writing"), which shows the full address first and honors the admin
//  block list (sql/blocked_link_sites.sql). Refused outright, and never linked:
//    - anything that isn't an ordinary web address (scripts, logins in the
//      address like https://cashtab.com@evil.com, bare IPs, odd ports)
//    - link shorteners, which hide where they go
//    - names imitating Cashtab, e.cash, eGift or us: our readers hold wallets,
//      and a new fake is on nobody's danger list yet
//
//  The feed and comments stay trusted-sites-only.
// =============================================================================

import { externalUrlHref, POW_HOSTS } from './contentLinks'

export const OUT_PATH = '/out'
const MAX_URL = 2000

const SHORTENERS = new Set([
  'bit.ly', 'bitly.com', 'tinyurl.com', 't.co', 'goo.gl', 'is.gd', 'v.gd', 'ow.ly', 'buff.ly',
  'rb.gy', 'cutt.ly', 't.ly', 'tiny.cc', 'shorturl.at', 'rebrand.ly', 'lnkd.in', 'adf.ly',
  'shorte.st', 's.id', 'tr.im', 'qr.ae', 'bl.ink', 'soo.gd', 'clck.ru', 'u.to',
])

/** Fold the swaps used in fake names: 0→o, 1/i→l, 3→e … */
const SWAPS = { 0: 'o', 1: 'l', i: 'l', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', 9: 'g' }
const fold = (s) => s.replace(/[01i345789]/g, (c) => SWAPS[c]).replace(/vv/g, 'w')

/** How many single-letter slips (add, drop, change, swap neighbours) apart. */
function slips(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i])
  for (let j = 0; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1] ? 0 : 1
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + same)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
      }
    }
  }
  return d[a.length][b.length]
}

const CASHTAB = 'cashtab'
const POW = fold('proofofwriting')
// Real words one letter away from "cashtab".
const NOT_CASHTAB = new Set(['cashtag', 'cashtap'])
const WALLET_WORDS = /wallet|claim|airdrop|support|official|login|recover|bonus|giveaway/

/** True when a site's name imitates Cashtab, e.cash, eGift or Proof of Writing. */
export function isLookalikeHost(host) {
  const h = String(host ?? '').toLowerCase()
  // Foreign-letter names reach us as "xn--<the plain letters>-<code>"; compare
  // the plain letters, which for a disguised name are most of the real one.
  const parts = h.split('.').flatMap((label) =>
    label.startsWith('xn--') ? [label.slice(4).replace(/-[^-]*$/, '')] : label.split('-'),
  )
  const joined = h.replace(/[.-]/g, '')
  const folded = fold(joined).replace(/cashtable/g, '')
  if (folded.includes(CASHTAB) || folded.includes(POW) || folded.includes(fold('egiftcash'))) return true
  // e.cash written into a longer name, or a disguised "e" in front of .cash
  if (/(^|[.-])[e3][.-]cash([.-]|$)/.test(h) || /(^|\.)xn--[^.]*\.cash$/.test(h)) return true
  if (/[e3]cash/.test(joined) && WALLET_WORDS.test(joined)) return true
  return parts.some(
    (p) =>
      (!NOT_CASHTAB.has(p) && slips(fold(p), CASHTAB) <= 1) || slips(fold(p), POW) <= 2,
  )
}

/**
 * Judge an address an author wants to link to.
 * @returns {{ ok: true, url: string, host: string, trusted: boolean }
 *   | { ok: false, reason: 'invalid' | 'shortener' | 'lookalike' }}
 */
export function checkOutboundUrl(raw) {
  const invalid = { ok: false, reason: 'invalid' }
  const src = String(raw ?? '').trim()
  if (!src || src.length > MAX_URL) return invalid
  let u
  try {
    u = new URL(src)
  } catch {
    return invalid
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return invalid
  if (u.username || u.password || u.port) return invalid
  const host = u.hostname.toLowerCase()
  // A real name with a real ending: not an IP, "localhost" or "[::1]".
  if (!/^(?:[a-z0-9_-]+\.)+(?:[a-z]{2,}|xn--[a-z0-9-]+)$/.test(host)) return invalid
  if (POW_HOSTS.has(host)) return invalid // an on-site link, handled elsewhere
  const trusted = externalUrlHref(src) != null
  if (!trusted) {
    if (SHORTENERS.has(host.replace(/^www\./, ''))) return { ok: false, reason: 'shortener' }
    if (isLookalikeHost(host)) return { ok: false, reason: 'lookalike' }
  }
  return { ok: true, url: u.toString(), host, trusted }
}

/** What to tell someone about a refused address. */
export const OUTBOUND_REFUSED = {
  invalid: 'That doesn’t look like a full web address.',
  shortener: 'Short links hide where they go. Use the full address instead.',
  lookalike: 'That site’s name is too close to Cashtab, eCash or Proof of Writing, so it can’t be linked.',
}

/** The /out address for a link to a site that isn't trusted. */
export const outHref = (url) => `${OUT_PATH}?u=${encodeURIComponent(url)}`

/** The real address behind an /out link (or the address itself). */
export function unwrapOutHref(href) {
  const s = String(href ?? '')
  if (!s.startsWith(`${OUT_PATH}?`)) return s
  return new URLSearchParams(s.slice(OUT_PATH.length + 1)).get('u') ?? ''
}

/** The site name shown beside a link. */
export const siteLabel = (host) => host.replace(/^www\./, '')

/** True when the link's own words already start with that site's address. */
export function textShowsSite(text, host) {
  const t = String(text ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '')
  const site = siteLabel(host)
  return t === site || (t.startsWith(site) && /[/?#]/.test(t[site.length]))
}

/** `host` and every wider name it belongs to: a.b.com -> a.b.com, b.com. */
function hostAndParents(host) {
  const labels = host.split('.')
  return labels.slice(0, -1).map((_, i) => labels.slice(i).join('.'))
}

/** Is this site (or a wider name it sits under) on the admin block list?
 *  Server-only: takes the service-role client. Throws if the list can't be read. */
export async function isBlockedSite(db, host) {
  const { data, error } = await db
    .from('blocked_link_sites')
    .select('site')
    .in('site', hostAndParents(host))
    .limit(1)
  // The table hasn't been created yet (sql/blocked_link_sites.sql): nothing blocked.
  if (error?.code === 'PGRST205' || error?.code === '42P01') return false
  if (error) throw new Error(`blocked_link_sites: ${error.message}`)
  return (data ?? []).length > 0
}
