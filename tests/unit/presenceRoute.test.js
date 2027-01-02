// The presence beacon's Redis bill. Presence has used up the monthly request cap
// twice, so the exact commands per beat are pinned here.
import { beforeEach, expect, it, vi } from 'vitest'

const redis = vi.hoisted(() => ({
  zadd: vi.fn(),
  get: vi.fn(),
  zremrangebyscore: vi.fn(),
  zcard: vi.fn(),
  set: vi.fn(),
  expire: vi.fn(),
}))
const getRedis = vi.hoisted(() => vi.fn())
vi.mock('@/lib/rateLimit', () => ({ getRedis }))

import { POST } from '@/app/api/presence/route'

const CHROME =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36'
const ID = '0f8fad5b-d9cb-469f-a165-70867728950e'

async function beat(body, userAgent = CHROME) {
  const headers = { 'content-type': 'application/json' }
  if (userAgent) headers['user-agent'] = userAgent
  const res = await POST(
    new Request('http://localhost/api/presence', { method: 'POST', headers, body: JSON.stringify(body) }),
  )
  return res.json()
}
/** The Redis commands sent, in order. */
const commands = () =>
  Object.entries(redis)
    .flatMap(([name, fn]) => fn.mock.invocationCallOrder.map((at) => [at, name]))
    .sort((a, b) => a[0] - b[0])
    .map(([, name]) => name)

beforeEach(() => {
  vi.clearAllMocks()
  getRedis.mockReturnValue(redis)
  redis.get.mockResolvedValue(null)
  redis.zcard.mockResolvedValue(3)
})

it.each([
  ['Googlebot', 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'],
  ['headless Chrome', CHROME.replace('Chrome/', 'HeadlessChrome/')],
  ['a script', 'curl/8.7.1'],
  ['no user-agent', ''],
])('ignores %s without touching Redis', async (_name, userAgent) => {
  expect(await beat({ id: ID, count: true }, userAgent)).toEqual({ ok: true, count: null })
  expect(getRedis).not.toHaveBeenCalled()
  expect(commands()).toEqual([])
})

it('spends one command on a regular beat', async () => {
  expect(await beat({ id: ID, count: false })).toEqual({ ok: true })
  expect(commands()).toEqual(['zadd'])
  expect(redis.zadd).toHaveBeenCalledWith('presence:v1', { score: expect.any(Number), member: ID })
})

it('spends two on a beat that reads the cached count', async () => {
  redis.get.mockResolvedValue(7)
  expect(await beat({ id: ID, count: true })).toEqual({ ok: true, count: 7 })
  expect(commands()).toEqual(['zadd', 'get'])
})

it('recounts the last 360 seconds, and caches it, when the cached count has expired', async () => {
  expect(await beat({ id: ID, count: true })).toEqual({ ok: true, count: 3 })
  expect(commands()).toEqual(['zadd', 'get', 'zremrangebyscore', 'zcard', 'set', 'expire'])
  const now = redis.zadd.mock.calls[0][1].score
  const [key, from, to] = redis.zremrangebyscore.mock.calls[0]
  expect([key, from]).toEqual(['presence:v1', 0])
  expect(Math.abs(now - 360_000 - to)).toBeLessThan(1_000)
  expect(redis.set).toHaveBeenCalledWith('presence:count:v1', 3, { ex: 45 })
  expect(redis.expire).toHaveBeenCalledWith('presence:v1', 1_200)
})

it('hides the number when Redis fails', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  redis.zadd.mockRejectedValueOnce(new Error('max requests limit exceeded'))
  expect(await beat({ id: ID, count: true })).toEqual({ ok: true, count: null })
})
