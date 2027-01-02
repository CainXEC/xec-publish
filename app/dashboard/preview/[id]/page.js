import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import FeedTopbar from '@/components/feed/FeedTopbar'
import { FEED_CSS } from '@/components/feed/feedTheme'
import { ARTICLE_CSS } from '@/app/posts/[slug]/articleTheme'
import ArticleProse from '@/components/ArticleProse'
import ArticleAudioPlayer from '@/components/ArticleAudioPlayer'
import { latestAudio, unpaidAudioFee } from '@/lib/articleAudio'
import { adminDb } from '@/lib/db'
import { getAuthedAccount } from '@/lib/authHelpers'
import { sanitizePostBodyHtml } from '@/lib/sanitizePostBodyHtml'
import { splitPostBodyAtPaywall } from '@/lib/splitPostBodyAtPaywall'
import PreviewPublishControls from '@/components/dashboard/PreviewPublishControls'
import {
  articlePublishFeeXec,
  describeArticleFee,
  unpaidArticleImages,
} from '@/lib/articleImages'

function authorFromPost(post) {
  const a = post.authors
  if (!a) return null
  return Array.isArray(a) ? a[0] ?? null : a
}

export default async function DraftPreviewPage({ params, searchParams }) {
  const { id: rawId } = await params
  const id = typeof rawId === 'string' ? rawId.trim() : ''
  if (!id) {
    notFound()
  }

  const sp = (await searchParams) ?? {}
  const paymentBlocked = sp.needsPayment === '1'

  const acct = await getAuthedAccount()
  if (!acct?.authorId) {
    redirect('/login')
  }

  const supabase = adminDb()
  const { data: post, error } = await supabase
    .from('posts')
    .select(
      'id, title, slug, teaser, body, paid_images, price_xec, created_at, author_id, published, publish_paid, topic, authors(username)',
    )
    .eq('id', id)
    .eq('author_id', acct.authorId)
    .maybeSingle()

  if (error || !post) {
    notFound()
  }

  if (post.published) {
    notFound()
  }

  const author = authorFromPost(post)
  const username = author?.username?.trim()
  // Mirror the reader's paywall exactly: the "Preview" is everything BEFORE the
  // paywall marker (what a non-paying reader sees), and the rest is the locked
  // remainder shown ONCE below the divider — not the short `teaser` field over
  // the top of the full body, which showed too little and then repeated it all.
  const { bodyPublic, bodyLocked, hasPaywall } = splitPostBodyAtPaywall(post.body, {
    postId: post.id,
  })
  // Sanitize even though this is the author's own draft: every other article
  // render path goes through sanitizePostBodyHtml (bodies are stored raw), and a
  // dangerouslySetInnerHTML sink on raw DB HTML is a self-XSS footgun otherwise.
  // Every picture shows here: this previews the article as it will be once
  // published, and publishing pays for any picture not yet paid for.
  const publicHtml = sanitizePostBodyHtml(bodyPublic, { images: 'all' })
  const lockedHtml = bodyLocked != null ? sanitizePostBodyHtml(bodyLocked, { images: 'all' }) : ''
  const publishPaid = post.publish_paid === true
  const unpaidPictures = unpaidArticleImages(post.body, post.paid_images).length
  const audio = await latestAudio(supabase, post.id)
  const audioFeeXec = unpaidAudioFee(audio?.paid ? null : audio)
  const feeDue = articlePublishFeeXec({ publishPaid, unpaidCount: unpaidPictures, audioFeeXec }) > 0
  const priceLabel = Number(post.price_xec) > 0 ? Number(post.price_xec).toLocaleString() : null

  return (
    <div className="pow-article">
      <style>{ARTICLE_CSS}</style>
      <style>{PREVIEW_CSS}</style>

      {/* Shared feed header — draft preview is author-only, so it carries the
          dashboard link + log out in the hamburger. Hosted in its own .pow-feed
          scope so it matches the homepage header. */}
      <div className="pow-feed topbar-host">
        <style>{FEED_CSS}</style>
        <FeedTopbar signedIn isAuthor showLogout />
      </div>

      <div className="previewbar">
        <span className="previewbar-label">
          <span aria-hidden>●</span> Preview — not yet published
        </span>
        <PreviewPublishControls
          postId={post.id}
          publishPaid={!feeDue}
          topic={post.topic}
        />
      </div>

      {feeDue ? (
        <p className="feenote" role={paymentBlocked ? 'alert' : undefined}>
          {paymentBlocked ? 'Publishing was blocked: this draft’s fee hasn’t been paid. ' : ''}
          {describeArticleFee({ publishPaid, unpaidCount: unpaidPictures, audioFeeXec })}{' '}
          Pay it right here to go live — no need to return to the editor.
        </p>
      ) : null}

      <main className="wrap">
        <article className="article">
          <h1 className="arttitle">{post.title}</h1>
          <div className="artbyline">
            <span>By</span>
            {username ? (
              <Link href={`/u/${encodeURIComponent(username)}`} className="bylink">
                {username}
              </Link>
            ) : (
              <span>Unknown author</span>
            )}
          </div>

          {audio ? (
            <ArticleAudioPlayer postId={post.id} durationS={audio.duration_s} mode="draft" />
          ) : null}

          {hasPaywall ? (
            <>
              {/* The free preview: exactly what a reader sees before paying. */}
              <section className="section">
                <p className="preview-head">Preview — what readers see free</p>
                <ArticleProse html={publicHtml} />
              </section>

              {/* The paywall line, then the locked remainder ONCE (you can read
                  it — it's your draft — but it's clearly the paid portion). */}
              <div className="paywalldiv" role="separator">
                <span className="paywalldiv-line" aria-hidden />
                <span className="paywalldiv-label">
                  🔒 Paywall{priceLabel ? ` — readers pay ${priceLabel} XEC to unlock` : ''}
                </span>
                <span className="paywalldiv-line" aria-hidden />
              </div>

              {lockedHtml ? (
                <section className="section lockedsection">
                  <ArticleProse html={lockedHtml} />
                </section>
              ) : null}
            </>
          ) : (
            // No paywall marker: the whole article is free — show it once, and
            // say so, since a reader would get all of it without paying.
            <section className="section">
              <p className="preview-head">No paywall — readers see the whole article free</p>
              <ArticleProse html={publicHtml} />
            </section>
          )}
        </article>
      </main>
    </div>
  )
}

// Draft-preview banner, layered on ARTICLE_CSS. Amber warning tone for the
// "not yet published" strip; the Publish button reuses the neon action style.
const PREVIEW_CSS = `
.pow-article .previewbar{max-width:760px;margin:18px auto 0;display:flex;flex-wrap:wrap;align-items:center;
  justify-content:space-between;gap:12px;border:1px solid #7a5a12;background:rgba(240,192,75,.08);
  border-radius:12px;padding:12px 16px;}
.pow-article .previewbar-label{display:inline-flex;align-items:center;gap:8px;font-size:12px;letter-spacing:.14em;
  text-transform:uppercase;color:#f0c04b;}
.pow-article .preview-publish{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:10px 14px;}
.pow-article .preview-topic{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--dim);}
.pow-article .preview-topic select{min-height:40px;padding:7px 10px;border:1px solid var(--line);border-radius:9px;
  background:var(--panel);color:var(--text);font:inherit;font-size:13px;cursor:pointer;}
.pow-article .preview-topic-missing{flex-basis:100%;margin:0;text-align:right;font-size:13px;color:var(--text);}
.pow-article .publishbtn{background:transparent;color:var(--neon);border:1px solid var(--neon);border-radius:9px;
  padding:9px 18px;font:inherit;font-size:13px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;cursor:pointer;
  box-shadow:0 0 16px rgba(0,255,156,.14),inset 0 0 12px rgba(0,255,156,.05);
  transition:background .15s,color .15s,box-shadow .15s;}
.pow-article .publishbtn:hover{background:var(--neon);color:#04120c;box-shadow:0 0 26px rgba(0,255,156,.5);}
.pow-article .publishbtn:disabled{opacity:.6;cursor:default;box-shadow:none;}
.pow-article .publishlink{display:inline-block;text-decoration:none;}
.pow-article .feenote{max-width:760px;margin:10px auto 0;padding:0 16px;font-size:13px;line-height:1.5;color:#f0c04b;}

/* Paywall divider between the free preview and the locked remainder — the same
   boundary the reader hits, drawn once so the author sees exactly where it lands. */
.pow-article .paywalldiv{max-width:760px;margin:34px auto 8px;display:flex;align-items:center;gap:14px;}
.pow-article .paywalldiv-line{flex:1;height:1px;background:linear-gradient(90deg,transparent,var(--neon),transparent);opacity:.5;}
.pow-article .paywalldiv-label{flex:none;font-size:12px;font-weight:700;letter-spacing:.04em;color:var(--neon);white-space:nowrap;}
/* The locked remainder is legible (it's the author's own draft) but dimmed so
   it reads as "behind the paywall", not as more free preview. */
.pow-article .lockedsection{position:relative;}
.pow-article .lockedsection .prose{opacity:.82;}
`
