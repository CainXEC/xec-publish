import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getOutputScriptFromAddress } from 'ecashaddrjs'
import { contentHashHex, encodeFeedOpReturnRaw, FEED_ACTION } from '@/lib/feedProtocol'

// /api/verify-publish-payment prices the publish payment from the STORED body:
// 1,000 XEC on first publish + 1,000 per picture not yet paid for, or just the
// pictures for an already-published article — and records what it paid for.

const PLATFORM = 'ecash:qrw35trzq7hagejru2h3eqf5eyhxxmg4cul69u7am3'
const A = 'a'.repeat(64)
const B = 'b'.repeat(64)
const slot = (h) => `<div class="pimg-slot" data-image="${h}"></div>`

const state = vi.hoisted(() => ({ post: null, tx: null, postUpdate: null, publishInsert: null, audio: null, audioPaid: null }))

const dropOtherAudio = vi.hoisted(() => vi.fn(async () => {}))
vi.mock('@/lib/articleAudio', async (original) => ({
  ...(await original()),
  unpaidAudio: async () => state.audio,
  dropOtherAudio,
}))

vi.mock('@/lib/db', () => ({
  adminDb: () => ({
    from: (table) => {
      if (table === 'posts') {
        return {
          select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: state.post, error: null }) }) }),
          update: (payload) => {
            state.postUpdate = payload
            return { eq: async () => ({ error: null }) }
          },
        }
      }
      if (table === 'article_audio') {
        return {
          update: (payload) => ({
            eq: async (_col, id) => {
              state.audioPaid = { id, ...payload }
              return { error: null }
            },
          }),
        }
      }
      // publishes: txid reuse lookup + insert
      return {
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
        insert: (row) => {
          state.publishInsert = row
          return { select: () => ({ single: async () => ({ data: { id: 'pub-1' }, error: null }) }) }
        },
        delete: () => ({ eq: async () => ({ error: null }) }),
      }
    },
  }),
}))

vi.mock('@/lib/authHelpers', () => ({
  getAuthedAccount: async () => ({ authorId: 'author-1', accountId: 'acct-1' }),
}))

vi.mock('@/lib/rateLimit', () => ({
  rateLimit: async () => true,
  getClientIp: () => '1.2.3.4',
}))

vi.mock('chronik-client', () => ({
  ChronikClient: vi.fn(function ChronikClient() {
    return { tx: async () => state.tx }
  }),
}))

/** A transaction paying `xec` to the platform with a publish envelope over `body`. */
function payment(body, xec) {
  const opReturn = `6a${encodeFeedOpReturnRaw({ action: FEED_ACTION.PUBLISH, contentHash: contentHashHex(body) })}`
  return {
    outputs: [
      { sats: 0n, outputScript: opReturn },
      { sats: BigInt(xec * 100), outputScript: getOutputScriptFromAddress(PLATFORM) },
    ],
  }
}

async function verify() {
  const { POST } = await import('@/app/api/verify-publish-payment/route')
  const res = await POST({
    headers: { get: () => null },
    json: async () => ({ txid: 'f'.repeat(64), postId: 'post-1' }),
  })
  return { status: res.status, data: await res.json() }
}

describe('/api/verify-publish-payment — pictures', () => {
  beforeEach(() => {
    process.env.PLATFORM_XEC_ADDRESS = PLATFORM
    state.postUpdate = null
    state.publishInsert = null
    state.audio = null
    state.audioPaid = null
    dropOtherAudio.mockClear()
  })

  it('first publish without pictures: exactly 1,000 XEC, as before', async () => {
    const body = '<p>words</p>'
    state.post = { id: 'post-1', author_id: 'author-1', publish_paid: false, body, paid_images: [] }
    state.tx = payment(body, 1000)
    const { status, data } = await verify()
    expect(status).toBe(200)
    expect(data.paid).toBe(true)
    expect(state.publishInsert.amount_sats).toBe(100_000)
    expect(state.postUpdate).toEqual({ publish_paid: true, paid_images: [] })
  })

  it('first publish with 2 pictures needs 3,000 XEC and marks both paid', async () => {
    const body = `<p>words</p>${slot(A)}${slot(B)}`
    state.post = { id: 'post-1', author_id: 'author-1', publish_paid: false, body, paid_images: [] }
    state.tx = payment(body, 1000)
    const short = await verify()
    expect(short.status).toBe(400)
    expect(short.data.error).toMatch(/need exactly 300000 sats/)
    expect(state.postUpdate).toBeNull()

    state.tx = payment(body, 3000)
    const { status, data } = await verify()
    expect(status).toBe(200)
    expect(data.paid).toBe(true)
    expect(state.publishInsert.amount_sats).toBe(300_000)
    expect(state.postUpdate).toEqual({ publish_paid: true, paid_images: [A, B] })
  })

  it('a published article pays 1,000 XEC per added picture', async () => {
    const body = `<p>words</p>${slot(A)}${slot(B)}`
    state.post = { id: 'post-1', author_id: 'author-1', publish_paid: true, body, paid_images: [A] }
    state.tx = payment(body, 1000)
    const { status, data } = await verify()
    expect(status).toBe(200)
    expect(data.paid).toBe(true)
    expect(state.publishInsert.amount_sats).toBe(100_000)
    expect(state.postUpdate.paid_images).toEqual([A, B])
  })

  it('nothing owed on a published article with every picture paid for', async () => {
    const body = `<p>words</p>${slot(A)}`
    state.post = { id: 'post-1', author_id: 'author-1', publish_paid: true, body, paid_images: [A] }
    const { status, data } = await verify()
    expect(status).toBe(200)
    expect(data.already_paid).toBe(true)
    expect(state.postUpdate).toBeNull()
  })

  it('a 19.2 MB recording adds 10,000 XEC to a first publish and is marked paid', async () => {
    const body = '<p>words</p>'
    state.post = { id: 'post-1', author_id: 'author-1', publish_paid: false, body, paid_images: [] }
    state.audio = { id: 'rec-1', paid: false, bytes: 19_200_000 }
    state.tx = payment(body, 1000)
    expect((await verify()).status).toBe(400)
    expect(state.audioPaid).toBeNull()

    state.tx = payment(body, 11_000)
    expect((await verify()).data.paid).toBe(true)
    expect(state.audioPaid).toEqual({ id: 'rec-1', paid: true })
    expect(dropOtherAudio).toHaveBeenCalledWith(expect.anything(), 'post-1', 'rec-1')
  })

  it('a small recording added to a published article costs the 1,000 XEC minimum', async () => {
    const body = '<p>words</p>'
    state.post = { id: 'post-1', author_id: 'author-1', publish_paid: true, body, paid_images: [] }
    state.audio = { id: 'rec-1', paid: false, bytes: 900_000 }
    state.tx = payment(body, 1000)
    expect((await verify()).data.paid).toBe(true)
    expect(state.publishInsert.amount_sats).toBe(100_000)
    expect(state.audioPaid).toEqual({ id: 'rec-1', paid: true })
  })

  it('a picture payment must commit to the current body', async () => {
    const body = `<p>words</p>${slot(A)}${slot(B)}`
    state.post = { id: 'post-1', author_id: 'author-1', publish_paid: true, body, paid_images: [A] }
    state.tx = payment(`<p>an older version</p>${slot(A)}`, 1000)
    const { status, data } = await verify()
    expect(status).toBe(400)
    expect(data.error).toMatch(/does not match/)
    expect(state.postUpdate).toBeNull()
  })
})
