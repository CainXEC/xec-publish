import { afterEach, expect, it, vi } from 'vitest'
import { articleViews, publicViewCounts } from '@/lib/viewCounts'

afterEach(() => vi.restoreAllMocks())
const db = (result) => ({ rpc: vi.fn().mockResolvedValue(result) })

it('shows 0 for an article nobody has viewed', async () => {
  const counts = await publicViewCounts(db({ data: [{ kind: 'article', item_id: 'a', views: 3 }], error: null }), { articles: ['a', 'b'] })
  expect([articleViews(counts, 'a'), articleViews(counts, 'b')]).toEqual([3, 0])
})

it('never calls a failed read 0', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const counts = await publicViewCounts(db({ data: null, error: { message: 'down' } }), { articles: ['a'] })
  expect(articleViews(counts, 'a')).toBeNull()
  const thrown = await publicViewCounts({ rpc: vi.fn().mockRejectedValue(new Error('down')) }, { articles: ['a'] })
  expect(articleViews(thrown, 'a')).toBeNull()
})
