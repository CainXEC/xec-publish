import { notFound } from 'next/navigation'
import { getAuthedAccount } from '@/lib/authHelpers'
import { EXTERNAL_LINK_DOMAINS } from '@/lib/contentLinks'
import { adminDb } from '@/lib/db'
import { FEED_CSS } from '@/components/feed/feedTheme'
import FeedTopbar from '@/components/feed/FeedTopbar'
import AdminBack from '@/components/admin/AdminBack'
import BlockedSites from '@/components/admin/BlockedSites'

export const dynamic = 'force-dynamic'

export const metadata = {
  title: 'Blocked sites — proofofwriting',
  robots: { index: false, follow: false },
}

// /admin/links — sites article links can't open (lib/outboundLinks). Gated by
// getAuthedAccount().isAdmin, 404 for everyone else.
export default async function BlockedSitesPage({ searchParams }) {
  const acct = await getAuthedAccount()
  if (!acct?.isAdmin) notFound()

  const { site } = await searchParams
  const { data, error } = await adminDb()
    .from('blocked_link_sites')
    .select('site')
    .order('created_at', { ascending: false })

  return (
    <div className="pow-feed">
      <style>{FEED_CSS}</style>
      <FeedTopbar signedIn isAuthor={Boolean(acct.authorId)} />
      <main className="wrap">
        <AdminBack />
        <h1 className="aq-head">Blocked sites</h1>
        <p className="aq-sub">
          Links to a blocked site stop opening right away, in every article. Blocking example.com also
          blocks everything under it, like shop.example.com. Trusted sites ({EXTERNAL_LINK_DOMAINS.join(', ')})
          open directly and can’t be blocked here.
        </p>
        {error ? (
          <div className="aq-empty">Couldn’t load the list: {error.message}</div>
        ) : (
          <BlockedSites sites={(data ?? []).map((r) => r.site)} initialSite={typeof site === 'string' ? site : ''} />
        )}
      </main>
    </div>
  )
}
