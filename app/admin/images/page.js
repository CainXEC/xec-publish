import { notFound } from 'next/navigation'
import { getAuthedAccount } from '@/lib/authHelpers'
import { adminDb } from '@/lib/db'
import { formatIdentity } from '@/lib/formatIdentity'
import { feedImageUrl } from '@/lib/feedImages'
import { FEED_CSS } from '@/components/feed/feedTheme'
import FeedTopbar from '@/components/feed/FeedTopbar'
import AdminBack from '@/components/admin/AdminBack'
import RemoveFeedImage from '@/components/admin/RemoveFeedImage'

export const dynamic = 'force-dynamic'

export const metadata = {
  title: 'Pictures — proofofwriting',
  robots: { index: false, follow: false },
}

// =============================================================================
//  /admin/images — every picture uploaded (posts, articles, comments, profile
//  pictures), newest first
//  (feed_images, sql/feed_images.sql).
//
//  Passed pictures show with a Remove button (deletes the file so it stops
//  loading everywhere). Refused uploads are listed WITHOUT the picture — their
//  file was never stored — with the safety check's category and reason, so a
//  child-safety refusal can be followed up. Gated by getAuthedAccount().isAdmin,
//  404 for everyone else.
// =============================================================================

const LIMIT = 150

const CATEGORY_LABEL = {
  child_safety: 'child safety',
  sexual: 'sexual',
  violence: 'violence / gore',
  hate: 'hate',
  refused: 'check declined',
  other: 'other',
}

function timeText(iso) {
  try {
    return new Date(iso).toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZone: 'America/Los_Angeles',
    })
  } catch {
    return iso
  }
}

export default async function FeedImagesAdminPage() {
  const acct = await getAuthedAccount()
  if (!acct?.isAdmin) notFound()

  const db = adminDb()
  const { data: rows, error } = await db
    .from('feed_images')
    .select('hash, account_id, status, category, reason, width, height, bytes, created_at, removed_at')
    .order('created_at', { ascending: false })
    .limit(LIMIT)

  // Uploader bylines (handle if held, else primary address) + profile links.
  const ids = [...new Set((rows ?? []).map((r) => r.account_id).filter(Boolean))]
  const people = new Map()
  if (ids.length) {
    const { data: accts } = await db
      .from('accounts')
      .select('id, display_handle, account_addresses(address, is_primary)')
      .in('id', ids)
    for (const a of accts ?? []) {
      const addrs = Array.isArray(a.account_addresses) ? a.account_addresses : []
      const address = addrs.find((x) => x?.is_primary)?.address ?? addrs[0]?.address ?? null
      const handle = a.display_handle ?? null
      people.set(a.id, {
        label: formatIdentity(handle, address) || 'unknown',
        href: handle ? `/@${handle}` : address ? `/a/${address}` : null,
      })
    }
  }

  const list = rows ?? []
  const blocked = list.filter((r) => r.status === 'blocked')
  const childSafety = blocked.filter((r) => r.category === 'child_safety')

  return (
    <div className="pow-feed">
      <style>{FEED_CSS}</style>
      <style>{IMG_CSS}</style>
      <FeedTopbar signedIn isAuthor={Boolean(acct.authorId)} />
      <main className="wrap">
        <AdminBack />
        <h1 className="aq-head">Pictures</h1>
        <p className="aq-sub">
          Every picture uploaded for posts, articles, comments and profiles, newest first (last {LIMIT}). Each one passed the
          automatic safety check before it was stored. Remove deletes the file, so the picture stops
          loading everywhere; the post&apos;s text stays. Refused uploads were never stored and show
          without the picture.
        </p>

        {childSafety.length ? (
          <div className="aq-card im-alert">
            {childSafety.length} upload{childSafety.length === 1 ? ' was' : 's were'} refused for child
            safety. The picture was not stored. Check the uploader below.
          </div>
        ) : null}

        {error ? (
          <div className="aq-empty">Couldn’t load pictures: {error.message}</div>
        ) : list.length === 0 ? (
          <div className="aq-empty">No pictures uploaded yet.</div>
        ) : (
          <div className="im-grid">
            {list.map((r) => {
              const who = people.get(r.account_id)
              return (
                <div key={r.hash} className={`im-card ${r.status}`}>
                  {r.status === 'ok' ? (
                    <a href={feedImageUrl(r.hash)} target="_blank" rel="noreferrer" className="im-thumb">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={feedImageUrl(r.hash)} alt="" loading="lazy" />
                    </a>
                  ) : (
                    <div className="im-thumb im-none">
                      {r.status === 'blocked' ? 'refused · not stored' : 'removed'}
                    </div>
                  )}
                  <div className="im-body">
                    <div className="aq-row-top">
                      <span className={`aq-status ${r.status === 'ok' ? 'published' : 'failed'}`}>
                        {r.status === 'ok' ? 'live' : r.status}
                      </span>
                      {r.status === 'blocked' && r.category ? (
                        <span className="im-cat">{CATEGORY_LABEL[r.category] ?? r.category}</span>
                      ) : null}
                    </div>
                    {r.reason ? <div className="aq-reason">{r.reason}</div> : null}
                    <div className="aq-row-meta">
                      {who?.href ? <a href={who.href}>{who.label}</a> : who?.label ?? 'unknown'} ·{' '}
                      {timeText(r.created_at)}
                      {r.width ? ` · ${r.width}×${r.height}` : ''}
                    </div>
                    <div className="aq-row-meta im-hash">{r.hash}</div>
                    {r.status === 'ok' ? <RemoveFeedImage hash={r.hash} /> : null}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </main>
    </div>
  )
}

const IMG_CSS = `
.pow-feed .aq-head{margin:26px 0 6px;font-size:20px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:var(--text);}
.pow-feed .aq-sub{font-size:12px;color:var(--dim);line-height:1.7;margin:0 0 24px;}
.pow-feed .aq-empty{border:1px dashed var(--line);border-radius:14px;color:var(--dim);font-size:12.5px;line-height:1.6;padding:26px 18px;text-align:center;}
.pow-feed .aq-card{border:1px solid var(--line);border-radius:14px;background:var(--panel);padding:14px 16px;margin:0 0 16px;font-size:12.5px;line-height:1.6;}
.pow-feed .im-alert{border-color:var(--no);color:var(--no);}
.pow-feed .aq-actions{display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin-top:10px;}
.pow-feed .aq-btn{font:inherit;font-size:12px;letter-spacing:.16em;text-transform:uppercase;cursor:pointer;
  background:transparent;color:var(--dim);border:1px solid var(--line);border-radius:8px;padding:7px 12px;
  transition:border-color .15s,color .15s;}
.pow-feed .aq-btn:hover:not(:disabled){border-color:var(--dim);}
.pow-feed .aq-btn.danger{color:var(--no);border-color:var(--no);}
.pow-feed .aq-btn:disabled{opacity:.55;cursor:default;}
.pow-feed .aq-error{width:100%;font-size:12px;color:var(--no);line-height:1.5;}
.pow-feed .aq-done{margin-top:10px;font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:var(--neon);}
.pow-feed .aq-row-top{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;}
.pow-feed .aq-status{flex:none;font-size:10px;letter-spacing:.18em;text-transform:uppercase;border:1px solid var(--line);border-radius:6px;padding:2px 7px;color:var(--dim);}
.pow-feed .aq-status.published{color:var(--neon);border-color:var(--neon);}
.pow-feed .aq-status.failed{color:var(--no);border-color:var(--no);}
.pow-feed .aq-row-meta{font-size:11px;color:var(--dim);margin-top:4px;line-height:1.6;word-break:break-word;}
.pow-feed .aq-row-meta a{color:var(--cyan);}
.pow-feed .aq-reason{font-size:12px;color:var(--text);opacity:.85;margin-top:4px;line-height:1.55;}
.pow-feed .im-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:14px;margin-bottom:40px;}
.pow-feed .im-card{border:1px solid var(--line);border-radius:14px;background:var(--panel);overflow:hidden;display:flex;flex-direction:column;}
.pow-feed .im-thumb{display:block;aspect-ratio:4/3;background:var(--panel2);}
.pow-feed .im-thumb img{width:100%;height:100%;object-fit:cover;display:block;}
.pow-feed .im-none{display:flex;align-items:center;justify-content:center;color:var(--dim);font-size:11px;letter-spacing:.14em;text-transform:uppercase;}
.pow-feed .im-body{padding:10px 12px 12px;}
.pow-feed .im-cat{font-size:11px;color:var(--no);letter-spacing:.08em;text-transform:uppercase;}
.pow-feed .im-hash{font-size:9.5px;opacity:.6;}
`
