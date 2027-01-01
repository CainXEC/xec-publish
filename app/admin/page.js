import { notFound } from 'next/navigation'
import Link from 'next/link'
import { getAuthedAccount } from '@/lib/authHelpers'
import { adminDb } from '@/lib/db'
import { countMintAttention } from '@/lib/mintPaymentAlerts'
import { FEED_CSS } from '@/components/feed/feedTheme'
import FeedTopbar from '@/components/feed/FeedTopbar'

export const dynamic = 'force-dynamic'

export const metadata = {
  title: 'Admin — proofofwriting',
  robots: { index: false, follow: false },
}

// /admin — every admin page in one list, reached from the menu (desktop) and the
// dashboard (phone). Gated by getAuthedAccount().isAdmin, 404 for everyone else.
export default async function AdminPage() {
  const acct = await getAuthedAccount()
  if (!acct?.isAdmin) notFound()

  // Counts are extras: the list must open even if one can't be read.
  const db = adminDb()
  const [drafts, mints] = await Promise.all([
    db.from('agent_queue').select('id', { count: 'exact', head: true }).eq('status', 'pending')
      .then((r) => r.count ?? 0, () => 0),
    countMintAttention(db).catch(() => 0),
  ])

  const pages = [
    { href: '/admin/top-story', name: 'Top story', what: 'The article in the big spot on the front page' },
    { href: '/admin/agent', name: 'Agent queue', what: 'Commission and review AI_SATOSHI’s essays', waiting: drafts },
    { href: '/admin/mints', name: 'Mint money', what: 'Handle payments that need a person', waiting: mints },
    { href: '/admin/images', name: 'Pictures', what: 'Every picture uploaded, and removing one' },
    { href: '/admin/links', name: 'Blocked sites', what: 'Sites that article links can’t open' },
  ]

  return (
    <div className="pow-feed">
      <style>{FEED_CSS}</style>
      <style>{CSS}</style>
      <FeedTopbar signedIn isAuthor={Boolean(acct.authorId)} />
      <main className="wrap">
        <h1 className="ad-head">Admin</h1>
        <nav className="ad-list" aria-label="Admin pages">
          {pages.map((p) => (
            <Link key={p.href} href={p.href}>
              <span>
                <b>{p.name}</b>
                <small>{p.what}</small>
              </span>
              {p.waiting > 0 ? <em>{p.waiting} waiting</em> : null}
            </Link>
          ))}
        </nav>
      </main>
    </div>
  )
}

const CSS = `
.pow-feed .ad-head{margin:28px 0 14px;font-size:22px;font-weight:700;}
.pow-feed .ad-list{display:block;border-bottom:1px solid var(--line);}
.pow-feed .ad-list a{display:flex;align-items:center;justify-content:space-between;gap:14px;min-height:64px;padding:12px 2px;
  border-top:1px solid var(--line);color:var(--text);}
.pow-feed .ad-list b{display:block;font-size:15px;}
.pow-feed .ad-list small{display:block;margin-top:3px;font-size:12.5px;line-height:1.5;color:var(--dim);}
.pow-feed .ad-list em{flex:none;font-style:normal;font-size:12.5px;color:var(--neon);}
.pow-feed .ad-list a:hover b{color:var(--cyan);}
`
