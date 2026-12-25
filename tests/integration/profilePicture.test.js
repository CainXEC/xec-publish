import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getOutputScriptFromAddress } from 'ecashaddrjs'
import { encodeFeedOpReturnRaw, decodeFeedOpReturn, FEED_ACTION } from '@/lib/feedProtocol'

// Profile pictures: handle owners only, 1,000 XEC to the platform per change, one
// payment = one use. Real protocol + payment matching; fake login, DB and chain.

const PLATFORM = 'ecash:qrw35trzq7hagejru2h3eqf5eyhxxmg4cul69u7am3'
const PAYER = 'ecash:qpw8gv2d7lahzfzsnakwefmfs6jhwex5zyfnejs2k6'
const HASH = 'c'.repeat(64)
const TXID = 'f'.repeat(64)

const state = vi.hoisted(() => ({
  acct: null,
  image: null, // the feed_images row
  used: [], // profile_pictures txids for this hash
  avatarNow: null, // accounts.avatar_hash on a re-read
  rpcResult: true,
  rpcCalls: [],
  accountUpdates: [],
  tx: null,
  find: null,
}))

vi.mock('@/lib/authHelpers', () => ({ getAuthedAccount: async () => state.acct }))
vi.mock('@/lib/rateLimit', () => ({ rateLimit: async () => true, getClientIp: () => '1.2.3.4' }))
vi.mock('@/lib/db', () => ({
  adminDb: () => ({
    from: (table) => ({
      select: () => ({
        eq: () => {
          const rows = Promise.resolve({ data: state.used.map((txid) => ({ txid })), error: null })
          rows.maybeSingle = async () => ({
            data: table === 'feed_images' ? state.image : { avatar_hash: state.avatarNow },
            error: null,
          })
          return rows
        },
      }),
      update: (payload) => ({
        eq: async (_col, id) => {
          state.accountUpdates.push({ table, payload, id })
          return { error: null }
        },
      }),
    }),
    rpc: async (name, args) => {
      state.rpcCalls.push({ name, args })
      return { data: state.rpcResult, error: null }
    },
  }),
}))
// Keep the REAL matcher; only the two functions that reach the network are swapped.
vi.mock('@/lib/verifyFeedPost', async (importOriginal) => {
  const real = await importOriginal()
  return {
    ...real,
    verifyFeedTxid: async (_txid, expected) => (state.tx ? real.matchFeedTx(state.tx, expected) : null),
    findFeedPayment: async (expected, opts) => {
      state.find = opts
      if (!state.tx || opts.excludeTxids.has(state.tx.txid)) return null
      return real.matchFeedTx(state.tx, expected)
    },
  }
})

const payment = (xec, hash = HASH) => ({
  txid: TXID,
  inputs: [{ outputScript: getOutputScriptFromAddress(PAYER) }],
  outputs: [
    { sats: 0, outputScript: `6a${encodeFeedOpReturnRaw({ action: FEED_ACTION.PICTURE, contentHash: hash })}` },
    { sats: xec * 100, outputScript: getOutputScriptFromAddress(PLATFORM) },
  ],
})

async function call(path, body) {
  const { POST } =
    path === 'prepare'
      ? await import('@/app/api/profile/picture/prepare/route')
      : await import('@/app/api/profile/picture/confirm/route')
  const res = await POST(
    new Request(`https://example.test/api/profile/picture/${path}`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  )
  return { status: res.status, data: await res.json() }
}

beforeEach(() => {
  process.env.PLATFORM_XEC_ADDRESS = PLATFORM
  Object.assign(state, {
    acct: { accountId: 'acct-1', handle: 'cain', avatar: null },
    image: { status: 'ok', width: 400, height: 400 },
    used: [],
    avatarNow: null,
    rpcResult: true,
    rpcCalls: [],
    accountUpdates: [],
    tx: null,
    find: null,
  })
})

describe('POST /api/profile/picture/prepare', () => {
  it('asks a handle owner for exactly 1,000 XEC to the platform, committing the picture', async () => {
    const { status, data } = await call('prepare', { hash: HASH })
    expect(status).toBe(200)
    expect(data).toMatchObject({ ok: true, hash: HASH, amountXec: 1000, payAddress: PLATFORM })
    // Whole XEC, never "1000.00": Android Cashtab drops the decimal point.
    expect(data.bip21Url).toMatch(/amount=1000(&|$)/)
    const raw = new URLSearchParams(data.bip21Url.split('?')[1]).get('op_return_raw')
    expect(decodeFeedOpReturn(`6a${raw}`)).toMatchObject({ action: FEED_ACTION.PICTURE, contentHash: HASH })
  })

  it('refuses accounts without a handle, and signed-out visitors', async () => {
    state.acct.handle = null
    expect((await call('prepare', { hash: HASH })).status).toBe(403)
    state.acct = null
    expect((await call('prepare', { hash: HASH })).status).toBe(401)
  })

  it('refuses a picture that is blocked, removed, unknown or not a 400×400 square', async () => {
    for (const image of [
      null,
      { status: 'blocked', width: 400, height: 400 },
      { status: 'removed', width: 400, height: 400 },
      { status: 'ok', width: 2048, height: 1024 },
    ]) {
      state.image = image
      expect((await call('prepare', { hash: HASH })).status).toBe(400)
    }
    expect((await call('prepare', { hash: '../x' })).status).toBe(400)
  })

  it('won’t charge for the picture already showing', async () => {
    state.acct.avatar = HASH
    expect((await call('prepare', { hash: HASH })).status).toBe(409)
  })
})

describe('POST /api/profile/picture/confirm', () => {
  it('waits until the payment is seen', async () => {
    const { data } = await call('confirm', { hash: HASH, since: 1 })
    expect(data).toEqual({ ok: true, status: 'awaiting_payment' })
    expect(state.rpcCalls).toHaveLength(0)
  })

  it('sets the picture once paid, on the signed-in account', async () => {
    state.tx = payment(1000)
    const { data } = await call('confirm', { hash: HASH, since: 1 })
    expect(data).toEqual({ ok: true, status: 'set', hash: HASH })
    expect(state.rpcCalls).toEqual([
      {
        name: 'set_profile_picture',
        args: {
          p_account_id: 'acct-1',
          p_hash: HASH,
          p_txid: TXID,
          p_payer_address: PAYER,
          p_amount_sats: 100_000,
        },
      },
    ])
  })

  it('ignores an underpayment or a payment for another picture, even by pasted txid', async () => {
    for (const tx of [payment(999), payment(1000, 'd'.repeat(64))]) {
      state.tx = tx
      const { data } = await call('confirm', { hash: HASH, since: 1, txid: TXID })
      expect(data.status).toBe('awaiting_payment')
    }
    expect(state.rpcCalls).toHaveLength(0)
  })

  it('going back to an old picture needs a new payment', async () => {
    state.tx = payment(1000)
    state.used = [TXID]
    expect((await call('confirm', { hash: HASH, since: 1 })).data.status).toBe('awaiting_payment')
    // ...and pasting the old transaction id is refused too.
    state.rpcResult = false
    expect((await call('confirm', { hash: HASH, since: 1, txid: TXID })).status).toBe(409)
  })

  it('treats losing the race to a parallel check as success', async () => {
    state.tx = payment(1000)
    state.rpcResult = false
    state.avatarNow = HASH
    expect((await call('confirm', { hash: HASH, since: 1 })).data.status).toBe('set')
  })

  it('says so without looking for a payment when it is already set', async () => {
    state.acct.avatar = HASH
    expect((await call('confirm', { hash: HASH, since: 1 })).data.status).toBe('set')
    expect(state.find).toBeNull()
    expect(state.rpcCalls).toHaveLength(0)
  })

  it('never shows a picture an admin took down before the payment landed', async () => {
    state.tx = payment(1000)
    state.image = { status: 'removed', width: 400, height: 400 }
    expect((await call('confirm', { hash: HASH, since: 1 })).status).toBe(400)
    expect(state.rpcCalls).toHaveLength(0)
  })
})

describe('PATCH /api/profile/picture', () => {
  const patch = async (body) => {
    const { PATCH } = await import('@/app/api/profile/picture/route')
    return PATCH(
      new Request('https://example.test/api/profile/picture', { method: 'PATCH', body: JSON.stringify(body) }),
    )
  }

  it('changes only the shape, only on the signed-in account, and asks for no payment', async () => {
    const res = await patch({ shape: 'square' })
    expect(await res.json()).toEqual({ ok: true, shape: 'square' })
    expect(state.accountUpdates).toEqual([
      { table: 'accounts', payload: { avatar_shape: 'square' }, id: 'acct-1' },
    ])
    expect(state.rpcCalls).toHaveLength(0)
  })

  it('refuses anything but circle or square', async () => {
    for (const body of [{ shape: 'hexagon' }, {}, null]) {
      expect((await patch(body)).status).toBe(400)
    }
    expect(state.accountUpdates).toHaveLength(0)
  })

  it('refuses accounts without a handle, and signed-out visitors', async () => {
    state.acct.handle = null
    expect((await patch({ shape: 'square' })).status).toBe(403)
    state.acct = null
    expect((await patch({ shape: 'square' })).status).toBe(401)
    expect(state.accountUpdates).toHaveLength(0)
  })
})

describe('DELETE /api/profile/picture', () => {
  it('clears only the signed-in account’s picture', async () => {
    const { DELETE } = await import('@/app/api/profile/picture/route')
    expect((await DELETE()).status).toBe(200)
    expect(state.accountUpdates).toEqual([
      { table: 'accounts', payload: { avatar_hash: null }, id: 'acct-1' },
    ])
    state.acct = null
    expect((await DELETE()).status).toBe(401)
  })
})
