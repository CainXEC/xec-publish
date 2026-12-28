// @vitest-environment node
// An old order priced in POW records an XEC-equivalent it was never paid. A refund
// must send nothing for it, and must still send a real XEC buyer their XEC back.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ row: null, updates: [], action: vi.fn(), broadcast: vi.fn() }))
vi.mock('@/lib/db', () => ({
  adminDb: () => ({
    from: (table) => {
      const q = {
        update: (v) => { m.updates.push([table, v]); return q },
        select: () => q, eq: () => q, or: () => q,
        maybeSingle: async () => ({ data: m.row }),
        then: (ok) => ok({ data: table === 'mint_lock' ? [{ id: 1 }] : null, error: null }),
      }
      return q
    },
  }),
}))
vi.mock('@/lib/mintHandleChild', () => ({
  loadMintWallet: () => ({ sync: async () => {}, action: m.action }),
  mintHandleChild: vi.fn(),
}))

import { refundContended } from '@/lib/mintProcessor'

const BUYER = 'ecash:qrwzys2q6xq98vwz0kjn6ulu5m6yljr5fyc909kalg'
const row = (pay_token) => ({ expected_sats: 1_000_000, payer_address: BUYER, status: 'contended', pay_token })
const rowUpdates = () => m.updates.filter(([t]) => t === 'pending_mints').map(([, v]) => v)

beforeEach(() => {
  vi.clearAllMocks()
  m.updates = []
  m.broadcast.mockResolvedValue({ success: true, broadcasted: ['f'.repeat(64)] })
  m.action.mockReturnValue({ build: () => ({ broadcast: m.broadcast }) })
})

describe('refunding a double-buy loser', () => {
  it('sends an XEC buyer exactly what they paid', async () => {
    m.row = row('xec')
    expect((await refundContended('id')).status).toBe('refunded')
    expect(m.action).toHaveBeenCalledWith({ outputs: [{ address: BUYER, sats: 1_000_000n }] })
    expect(rowUpdates()).toEqual([{ status: 'refunded', refund_txid: 'f'.repeat(64) }])
  })

  it('never sends XEC for an old POW order', async () => {
    m.row = row('pow')
    expect((await refundContended('id')).status).toBe('contended')
    expect(m.action).not.toHaveBeenCalled()
    expect(m.broadcast).not.toHaveBeenCalled()
    expect(rowUpdates()).toEqual([])
  })
})
