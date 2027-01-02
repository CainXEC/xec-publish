// Topics on the server: the front page's answer for a topic and for "For you", saving
// a reader's topics, and an admin correcting an article's.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = {}
const revalidateTag = vi.fn()
vi.mock('next/cache', () => ({ revalidateTag }))
vi.mock('@/lib/authHelpers', () => ({ getAuthedAccount: async () => state.acct }))
vi.mock('@/lib/rateLimit', () => ({ rateLimit: async () => true, getClientIp: () => 'ip' }))
vi.mock('@/lib/articleRail', () => ({
  ARTICLES_RAIL_CACHE_TAG: 'articles-rail',
  cachedRanking: async () => state.ranked,
  cachedStories: async (entries) => entries.map((e) => ({ id: e.id, topic: e.topic })),
  cachedTopStory: async () => state.top,
  viewerAccountId: async () => state.acct?.accountId ?? null,
  savedTopics: async (id) => (id ? state.saved : null),
  withoutBlocked: async (list) => list.filter((s) => s.id !== state.blocked),
}))
vi.mock('@/lib/db', () => ({
  adminDb: () => ({
    from: (table) => ({
      update: (values) => ({
        eq: (col, id) => {
          state.write = { table, values, [col]: id }
          const done = { error: null, data: { id } }
          return { ...done, select: () => ({ maybeSingle: async () => done }) }
        },
      }),
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { topic: 'life' }, error: null }) }) }),
    }),
  }),
}))
const { GET } = await import('@/app/api/articles/rail/route')
const { PUT } = await import('@/app/api/topics/favorites/route')
const { articleTopic, setArticleTopic } = await import('@/app/admin/topics/actions')

const rail = async (query) => (await GET(new Request(`http://x/api/articles/rail?${query}`))).json()
const ids = (j) => j.stories.map((s) => s.id)

beforeEach(() => {
  revalidateTag.mockClear()
  Object.assign(state, {
    acct: null, saved: null, blocked: null, write: null,
    top: { id: 'top', topic: 'ecash' },
    ranked: [
      { id: 'a', at: 4, count: 0, topic: 'ecash' },
      { id: 'b', at: 3, count: 0, topic: 'stories' },
      { id: 'c', at: 2, count: 0, topic: null },
      { id: 'd', at: 1, count: 0, topic: 'life' },
    ],
  })
})

describe('the front page by topic', () => {
  it('is unchanged without one, articles with no topic included', async () => {
    const j = await rail('range=latest')
    expect(ids(j)).toEqual(['a', 'b', 'c', 'd'])
    expect(j.top.id).toBe('top')
  })

  it('shows only the topic asked for, with the top story only where it belongs', async () => {
    const stories = await rail('range=latest&topic=stories')
    expect(ids(stories)).toEqual(['b'])
    expect(stories.top).toBeNull()
    expect((await rail('range=latest&topic=ecash')).top.id).toBe('top')
  })

  it('puts a reader’s topics first and marks them', async () => {
    const j = await rail('range=latest&topic=you&likes=life,nonsense')
    expect(ids(j)).toEqual(['d', 'a', 'b', 'c'])
    expect(j.stories.map((s) => s.featured === true)).toEqual([true, false, false, false])
    expect(j.top.id).toBe('top')
  })

  it('treats an unknown topic as none', async () => {
    expect(ids(await rail('range=latest&topic=pow'))).toHaveLength(4)
  })

  it('still drops blocked writers, the top story’s too', async () => {
    state.blocked = 'b'
    expect(ids(await rail('range=latest'))).toEqual(['a', 'c', 'd'])
    state.blocked = 'top'
    expect((await rail('range=latest')).top).toBeNull()
  })

  it('returns the account’s saved topics to a signed-in reader only', async () => {
    state.saved = ['tech']
    expect((await rail('range=latest')).favorites).toBeNull()
    state.acct = { accountId: 'me' }
    expect((await rail('range=latest')).favorites).toEqual(['tech'])
  })
})

describe('saving a reader’s topics', () => {
  const put = (topics) => PUT(new Request('http://x', { method: 'PUT', body: JSON.stringify({ topics }) }))

  it('needs a signed-in reader', async () => {
    expect((await put(['life'])).status).toBe(401)
    expect(state.write).toBeNull()
  })

  it('saves real topics to their own account, and an empty choice too', async () => {
    state.acct = { accountId: 'me' }
    expect((await put(['life', 'nonsense', 'life', 'ecash'])).status).toBe(200)
    expect(state.write).toEqual({ table: 'accounts', values: { favorite_topics: ['ecash', 'life'] }, id: 'me' })
    await put([])
    expect(state.write.values).toEqual({ favorite_topics: [] })
  })
})

describe('an admin correcting a topic', () => {
  it('refuses anyone else', async () => {
    for (const acct of [null, { accountId: 'x', isAdmin: false }]) {
      state.acct = acct
      expect(await setArticleTopic('p1', 'life')).toEqual({ error: 'Not authorized.' })
      await expect(articleTopic('p1')).rejects.toThrow('Not authorized.')
    }
    expect(state.write).toBeNull()
  })

  it('saves a real topic and refreshes the front page', async () => {
    state.acct = { accountId: 'me', isAdmin: true }
    expect(await articleTopic('p1')).toBe('life')
    expect(await setArticleTopic('p1', 'nonsense')).toEqual({ error: 'Not a topic.' })
    expect(await setArticleTopic('p1', 'world')).toEqual({ ok: true })
    expect(state.write).toEqual({ table: 'posts', values: { topic: 'world' }, id: 'p1' })
    expect(revalidateTag).toHaveBeenCalledWith('articles-rail')
  })
})
