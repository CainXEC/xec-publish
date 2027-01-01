// Reading view counts (sql/view_counts.sql). Server only.
// A count that can't be read is simply not shown: these never throw.

const TXID = /^[0-9a-f]{64}$/
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

/** The valid ids in an untrusted list, without repeats. */
function clean(list, pattern, max) {
  if (!Array.isArray(list)) return []
  return [...new Set(list.filter((x) => typeof x === 'string' && pattern.test(x)))].slice(0, max)
}
export const cleanPostIds = (list, max = 50) => clean(list, TXID, max)
export const cleanArticleIds = (list, max = 50) => clean(list, UUID, max)

async function read(supabase, fn, args) {
  const counts = { post: {}, article: {} }
  try {
    const { data, error } = await supabase.rpc(fn, args)
    if (error) {
      // PGRST202 = sql/view_counts.sql hasn't been run yet.
      if (error.code !== 'PGRST202') console.error(`[views] ${fn}:`, error.message)
      return counts
    }
    for (const r of data ?? []) if (counts[r.kind]) counts[r.kind][r.item_id] = Number(r.views) || 0
  } catch (e) {
    console.error(`[views] ${fn}:`, e?.message)
  }
  return counts
}

/** What everyone may see: { post: {txid: n}, article: {id: n} }, hidden ones absent. */
export function publicViewCounts(supabase, { posts = [], articles = [] }) {
  if (!posts.length && !articles.length) return Promise.resolve({ post: {}, article: {} })
  return read(supabase, 'get_public_view_counts', { p_posts: posts, p_articles: articles })
}

/** Every count on this account's own work. Other people's ids are ignored. */
export function ownViewCounts(supabase, accountId, { posts = [], articles = [] }) {
  return read(supabase, 'get_own_view_counts', { p_account: accountId, p_posts: posts, p_articles: articles })
}
