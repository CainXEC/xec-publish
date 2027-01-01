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

/** { post: {txid: n}, article: {id: n} }. An id with no views yet is
 *  absent, and `failed` is true when the counts couldn't be read at all.
 *  @param {any} supabase
 *  @param {{ posts?: string[], articles?: string[] }} ids
 *  @returns {Promise<{ post: Record<string, number>, article: Record<string, number>, failed?: boolean }>} */
export async function publicViewCounts(supabase, { posts = [], articles = [] }) {
  const counts = { post: {}, article: {} }
  if (!posts.length && !articles.length) return counts
  try {
    const { data, error } = await supabase.rpc('get_public_view_counts', { p_posts: posts, p_articles: articles })
    if (error) {
      // PGRST202 = sql/view_counts.sql hasn't been run yet.
      if (error.code !== 'PGRST202') console.error('[views] get_public_view_counts:', error.message)
      return { ...counts, failed: true }
    }
    for (const r of data ?? []) if (counts[r.kind]) counts[r.kind][r.item_id] = Number(r.views) || 0
  } catch (e) {
    console.error('[views] get_public_view_counts:', e?.message)
    return { ...counts, failed: true }
  }
  return counts
}

/** One article's count out of that: 0 when nobody has viewed it, null if unknown. */
export const articleViews = (counts, id) => (counts.failed ? null : (counts.article[id] ?? 0))
