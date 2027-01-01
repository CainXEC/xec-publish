'use server'

// =============================================================================
//  app/admin/links/actions.js — block / unblock a site for article links
//  (sql/blocked_link_sites.sql). Takes effect on the next click, everywhere.
//  Re-checks isAdmin server-side — a server action is a public endpoint, the
//  page's notFound() gate is not enough.
// =============================================================================

import { revalidatePath } from 'next/cache'
import { getAuthedAccount } from '@/lib/authHelpers'
import { externalUrlHref, POW_HOSTS } from '@/lib/contentLinks'
import { adminDb } from '@/lib/db'

/** "https://www.Evil.com/x" or "evil.com" -> "evil.com"; null if it isn't a site. */
function siteFrom(input) {
  const s = String(input ?? '').trim()
  try {
    const host = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`).hostname
    const site = host.toLowerCase().replace(/^www\./, '')
    return /^(?:[a-z0-9_-]+\.)+[a-z0-9-]{2,}$/.test(site) ? site : null
  } catch {
    return null
  }
}

export async function blockSite(_prev, formData) {
  const acct = await getAuthedAccount()
  if (!acct?.isAdmin) return { error: 'Not authorized.' }
  const site = siteFrom(formData.get('site'))
  if (!site) return { error: 'Enter a site, like example.com.' }
  if (POW_HOSTS.has(site) || externalUrlHref(`https://${site}`)) {
    return { error: `${site} is on the trusted list in the code, so it can’t be blocked here.` }
  }
  const { error } = await adminDb()
    .from('blocked_link_sites')
    .upsert({ site, blocked_by: acct.accountId }, { onConflict: 'site', ignoreDuplicates: true })
  if (error) return { error: error.message }
  revalidatePath('/admin/links')
  return { ok: `${site} is blocked.` }
}

export async function unblockSite(_prev, formData) {
  const acct = await getAuthedAccount()
  if (!acct?.isAdmin) return { error: 'Not authorized.' }
  const site = String(formData.get('site') ?? '')
  const { error } = await adminDb().from('blocked_link_sites').delete().eq('site', site)
  if (error) return { error: error.message }
  revalidatePath('/admin/links')
  return { ok: `${site} is unblocked.` }
}
