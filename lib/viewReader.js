// =============================================================================
//  viewReader.js — who a view belongs to, as a code that can't be traced back.
//
//  Signed in: the account. Otherwise: network address + kind of device. Mixed with
//  a server secret and the day, so a reader gets a new code every day and nothing
//  we store says who they are. The device is kept coarse (phone/computer + browser
//  name) on purpose: with the raw browser string, one script could invent a new
//  "reader" per request.
// =============================================================================

import { createHmac } from 'node:crypto'

const BOT =
  /bot|crawl|spider|slurp|scrape|headless|lighthouse|facebookexternalhit|python|curl|wget|axios|okhttp|node|java\/|go-http|phantom|puppeteer|playwright|selenium/i

export function isBotAgent(userAgent) {
  return !userAgent || BOT.test(userAgent)
}

function device(ua) {
  const os = /iPhone|iPad/i.test(ua) ? 'ios'
    : /Android/i.test(ua) ? 'android'
    : /Windows/i.test(ua) ? 'windows'
    : /Mac OS/i.test(ua) ? 'mac'
    : 'other'
  const browser = /Edg/i.test(ua) ? 'edge'
    : /Firefox|FxiOS/i.test(ua) ? 'firefox'
    : /Chrome|CriOS/i.test(ua) ? 'chrome'
    : /Safari/i.test(ua) ? 'safari'
    : 'other'
  return `${os}-${browser}`
}

/** An IPv6 user owns billions of addresses; their network is the first four groups. */
function network(ip) {
  const addr = String(ip).split(',')[0].trim().toLowerCase()
  if (!addr.includes(':')) return addr
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(addr)
  if (mapped) return mapped[1]
  const [head, tail] = addr.split('::')
  const left = head ? head.split(':') : []
  if (tail !== undefined) {
    const right = tail ? tail.split(':') : []
    while (left.length + right.length < 8) left.push('0')
    left.push(...right)
  }
  return left.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':')
}

export function readerCode({ accountId, ip, userAgent, now = new Date() }) {
  const secret = process.env.COOKIE_SECRET?.trim()
  if (!secret) throw new Error('COOKIE_SECRET is not set')
  const who = accountId ? `account:${accountId}` : `device:${network(ip)}|${device(userAgent)}`
  return createHmac('sha256', secret)
    .update(`view|${now.toISOString().slice(0, 10)}|${who}`)
    .digest('base64url')
    .slice(0, 22)
}
