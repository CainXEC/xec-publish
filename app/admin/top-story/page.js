import { notFound } from 'next/navigation'
import { getAuthedAccount } from '@/lib/authHelpers'
import { adminDb } from '@/lib/db'
import { FEED_CSS } from '@/components/feed/feedTheme'
import FeedTopbar from '@/components/feed/FeedTopbar'
import TopStoryPicker from '@/components/admin/TopStoryPicker'

export const dynamic = 'force-dynamic'

export const metadata = {
  title: 'Top story — proofofwriting',
  robots: { index: false, follow: false },
}

const RECENT = 30

// /admin/top-story — pick the article in the front page's big spot. Gated by
// getAuthedAccount().isAdmin, 404 for everyone else.
export default async function TopStoryPage({ searchParams }) {
  const acct = await getAuthedAccount()
  if (!acct?.isAdmin) notFound()

  const { article } = await searchParams
  const db = adminDb()
  const [picked, recent] = await Promise.all([
    db.from('top_story').select('posts(title, slug, legacy, published)').maybeSingle(),
    db.from('posts').select('title, slug, legacy').eq('published', true)
      .not('slug', 'is', null).neq('slug', '').not('title', 'is', null).neq('title', '')
      .order('created_at', { ascending: false }).limit(RECENT),
  ])
  const error = picked.error || recent.error

  return (
    <div className="pow-feed">
      <style>{FEED_CSS}</style>
      <FeedTopbar signedIn isAuthor={Boolean(acct.authorId)} />
      <main className="wrap ts-page">
        <h1>Top story</h1>
        <p>
          The article in the big spot on the front page. It stays there until you pick another or remove it.
        </p>
        {error ? (
          <p>Couldn’t load this page: {error.message}</p>
        ) : (
          <TopStoryPicker
            current={picked.data?.posts ?? null}
            recent={recent.data ?? []}
            initialArticle={typeof article === 'string' ? article : ''}
          />
        )}
      </main>
    </div>
  )
}
