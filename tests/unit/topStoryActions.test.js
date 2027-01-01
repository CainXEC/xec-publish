// Picking the front page's top story: admins only, by link or slug.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = { acct: null, post: null, looked: null, saved: null, cleared: false }
const query = {
  select: () => query,
  eq: (col, value) => {
    if (col === 'slug') state.looked = value
    return query
  },
  limit: async () => ({ data: state.post ? [state.post] : [], error: null }),
}
const revalidateTag = vi.fn()
vi.mock('next/cache', () => ({ revalidateTag, revalidatePath: vi.fn() }))
vi.mock('@/lib/articleRail', () => ({ ARTICLES_RAIL_CACHE_TAG: 'articles-rail' }))
vi.mock('@/lib/authHelpers', () => ({ getAuthedAccount: async () => state.acct }))
vi.mock('@/lib/db', () => ({
  adminDb: () => ({
    from: (table) =>
      table === 'posts'
        ? query
        : {
            select: () => ({ maybeSingle: async () => ({ data: state.pick ? { posts: { slug: state.pick } } : null }) }),
            upsert: async (row) => ((state.saved = row), { error: null }),
            delete: () => ({ eq: async () => ((state.cleared = true), { error: null }) }),
          },
  }),
}))
const { clearTopStory, isTopStory, setTopStory } = await import('@/app/admin/top-story/actions')
const form = (article) => {
  const f = new FormData()
  f.set('article', article)
  return f
}

beforeEach(() => {
  Object.assign(state, { acct: { isAdmin: true, accountId: 'me' }, post: { id: 'p1', title: 'A Walk' }, looked: null, saved: null, cleared: false, pick: null })
  revalidateTag.mockClear()
})

describe('top story actions', () => {
  it('refuses anyone who is not an admin', async () => {
    for (const acct of [null, { isAdmin: false, accountId: 'x' }]) {
      state.acct = acct
      expect(await setTopStory(null, form('a-walk'))).toEqual({ error: 'Not authorized.' })
      expect(await clearTopStory()).toEqual({ error: 'Not authorized.' })
    }
    expect(state.saved).toBeNull()
    expect(state.cleared).toBe(false)
  })

  it('tells an admin, and only an admin, whether an article is the pick', async () => {
    expect(await isTopStory('a-walk')).toBe(false)
    state.pick = 'a-walk'
    expect(await isTopStory('a-walk')).toBe(true)
    expect(await isTopStory('other')).toBe(false)
    state.acct = null
    expect(await isTopStory('a-walk')).toBe(false)
  })

  it('takes a slug or any form of the article’s link', async () => {
    for (const article of ['a-walk', 'https://www.proofofwriting.com/posts/a-walk?x=1#c', 'proofofwriting.com/a-walk/', ' /posts/a%2Dwalk ']) {
      expect(await setTopStory(null, form(article))).toEqual({ ok: '“A Walk” is the top story.' })
      expect(state.looked).toBe('a-walk')
    }
    expect(state.saved).toMatchObject({ only_row: true, post_id: 'p1', chosen_by: 'me' })
    expect(revalidateTag).toHaveBeenCalledWith('articles-rail')
  })

  it('says so when there is no such published article', async () => {
    state.post = null
    expect((await setTopStory(null, form('nope'))).error).toMatch(/No published article/)
    expect((await setTopStory(null, form('  '))).error).toMatch(/Paste/)
    expect(state.saved).toBeNull()
  })
})
