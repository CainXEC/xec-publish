import Link from 'next/link'
import { getAuthedAccount } from '@/lib/authHelpers'
import { adminDb } from '@/lib/db'
import { checkOutboundUrl, isBlockedSite, OUTBOUND_REFUSED, siteLabel } from '@/lib/outboundLinks'
import { FEED_CSS } from '@/components/feed/feedTheme'
import FeedTopbar from '@/components/feed/FeedTopbar'
import GoBackButton from '@/components/GoBackButton'

export const dynamic = 'force-dynamic'

export const metadata = {
  title: 'Leaving Proof of Writing',
  robots: { index: false, follow: false },
}

// =============================================================================
//  /out?u=<address> — where every article link to a site we don't already trust
//  lands first (lib/outboundLinks). It shows the real address and waits for a
//  tap; it NEVER redirects by itself. Everything is judged again here, on each
//  visit, so blocking a site (/admin/links) kills its links in every article.
// =============================================================================

export default async function LeavingPage({ searchParams }) {
  const { u } = await searchParams
  const res = checkOutboundUrl(typeof u === 'string' ? u : '')
  const acct = await getAuthedAccount().catch(() => null)

  let refused = res.ok ? null : OUTBOUND_REFUSED[res.reason]
  if (res.ok) {
    try {
      if (await isBlockedSite(adminDb(), res.host)) {
        refused = 'This site has been blocked on Proof of Writing.'
      }
    } catch (err) {
      console.error('[out]', err.message)
      refused = 'This link couldn’t be checked just now. Try again in a minute.'
    }
  }

  // The address split around the site name, so that part can stand out.
  const [before, after] = res.ok ? splitAtHost(res.url, res.host) : ['', '']

  return (
    <div className="pow-feed">
      <style>{FEED_CSS}</style>
      <style>{OUT_CSS}</style>
      <FeedTopbar signedIn={Boolean(acct)} isAuthor={Boolean(acct?.authorId)} />
      <main className="wrap">
        <div className="out-card">
          <h1>{refused ? 'This link is blocked' : 'You’re leaving Proof of Writing'}</h1>
          {refused ? (
            <p>{refused}</p>
          ) : (
            <>
              <p>This link was added by the article’s author. It goes to:</p>
              <p className="out-url">
                {before}
                <strong>{res.host}</strong>
                {after}
              </p>
              <p>
                Never type your wallet’s seed phrase into a site you reached from a link.
              </p>
            </>
          )}
          <div className="out-row">
            <GoBackButton className="out-btn main" />
            {refused ? null : (
              <a className="out-btn" href={res.url} rel="noopener noreferrer nofollow">
                Continue to {siteLabel(res.host)}
              </a>
            )}
          </div>
          {acct?.isAdmin && res.ok && !refused && !res.trusted ? (
            <p className="out-admin">
              <Link href={`/admin/links?site=${encodeURIComponent(siteLabel(res.host))}`}>
                Block this site
              </Link>
            </p>
          ) : null}
        </div>
      </main>
    </div>
  )
}

function splitAtHost(url, host) {
  const at = url.indexOf(host)
  return [url.slice(0, at), url.slice(at + host.length)]
}

const OUT_CSS = `
.pow-feed .out-card{max-width:560px;margin:32px auto;padding:24px;border:1px solid var(--line);border-radius:14px;background:var(--panel);}
.pow-feed .out-card h1{margin:0 0 14px;font-size:20px;line-height:1.3;color:var(--text);}
.pow-feed .out-card p{margin:0 0 14px;font-size:14px;line-height:1.6;color:var(--text);}
.pow-feed .out-card .out-url{padding:12px 14px;border:1px solid var(--line);border-radius:10px;color:var(--dim);overflow-wrap:anywhere;}
.pow-feed .out-url strong{color:var(--text);font-weight:700;}
.pow-feed .out-row{display:flex;flex-wrap:wrap;gap:10px;margin-top:20px;}
.pow-feed .out-btn{display:inline-flex;align-items:center;justify-content:center;min-height:44px;max-width:100%;padding:10px 18px;
  border:1px solid var(--line);border-radius:10px;background:transparent;color:var(--text);font:inherit;font-size:14px;
  text-decoration:none;cursor:pointer;overflow-wrap:anywhere;}
.pow-feed .out-btn:hover{border-color:var(--cyan);color:var(--cyan);}
.pow-feed .out-btn.main{border-color:var(--neon);color:var(--neon);font-weight:700;}
.pow-feed .out-card .out-admin{margin:18px 0 0;font-size:12px;}
`
