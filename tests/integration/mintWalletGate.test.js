// @vitest-environment node
// With the mint wallet not ready, neither a mint nor a claim may hand out a
// payment request, or write anything.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ ready: vi.fn(), from: vi.fn(), startClaim: vi.fn(), allowed: vi.fn() }))
vi.hoisted(() => {
  process.env.MINT_PAYMENT_ADDRESS = 'ecash:qrwzys2q6xq98vwz0kjn6ulu5m6yljr5fyc909kalg'
})
vi.mock('@/lib/mintWalletReady', () => ({ mintWalletReady: m.ready }))
vi.mock('@/lib/db', () => ({ adminDb: () => ({ from: m.from }) }))
vi.mock('@/lib/rateLimit', () => ({ rateLimit: m.allowed, getClientIp: () => '127.0.0.1' }))
vi.mock('@/lib/claimGrant', () => ({ startClaim: m.startClaim }))

import { POST as mintIntent } from '@/app/api/mint/intent/route'
import { POST as claimStart } from '@/app/api/claim/start/route'

const ask = (route, body) =>
  route(new Request('http://localhost/x', { method: 'POST', body: JSON.stringify(body) }))

beforeEach(() => {
  vi.clearAllMocks()
  m.allowed.mockResolvedValue(true)
  m.startClaim.mockResolvedValue({ ok: true, handle: 'someone' })
})

describe('handle payments and the mint wallet', () => {
  it('refuses a mint before touching the database', async () => {
    m.ready.mockResolvedValue(false)
    for (const payWith of [undefined, 'pow']) {
      const res = await ask(mintIntent, { handle: 'someone', payWith })
      const body = await res.json()
      expect(res.status).toBe(503)
      expect(body.ok).toBe(false)
      expect(JSON.stringify(body)).not.toMatch(/ecash:|bip21/)
    }
    expect(m.from).not.toHaveBeenCalled()
  })

  it('refuses to sell a handle for POW, even to a page left open from before', async () => {
    m.ready.mockResolvedValue(true)
    const res = await ask(mintIntent, { handle: 'someone', payWith: 'pow' })
    const body = await res.json()
    expect(res.status).toBe(400)
    expect(body.error).toMatch(/no longer be paid for in POW/)
    expect(JSON.stringify(body)).not.toMatch(/ecash:|bip21/)
    expect(m.from).not.toHaveBeenCalled()
  })

  it('refuses a claim before using the code', async () => {
    m.ready.mockResolvedValue(false)
    const res = await ask(claimStart, { handle: 'someone', code: 'abc' })
    expect(res.status).toBe(503)
    expect(m.startClaim).not.toHaveBeenCalled()
  })

  it('carries on as normal when the wallet is ready', async () => {
    m.ready.mockResolvedValue(true)
    const mint = await ask(mintIntent, { handle: 'not a valid handle!' })
    expect((await mint.json()).status).toBe('invalid')
    const claim = await ask(claimStart, { handle: 'someone', code: 'abc' })
    expect((await claim.json()).ok).toBe(true)
  })

  it('checks the rate limit first, so it cannot be used to flood the chain server', async () => {
    m.allowed.mockResolvedValue(false)
    expect((await ask(mintIntent, { handle: 'someone' })).status).toBe(429)
    expect((await ask(claimStart, { handle: 'someone', code: 'abc' })).status).toBe(429)
    expect(m.ready).not.toHaveBeenCalled()
  })
})
