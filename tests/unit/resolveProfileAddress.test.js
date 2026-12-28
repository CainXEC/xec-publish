// A profile must show the account's CURRENT address, whichever linked address or
// stale cached holder led there: an old wallet stays linked after an address
// change and may have been stolen.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const OLD = 'qp54xhk40f3fewpkp80pa9v28jr6940fmv38nxlahf'
const NEW = 'qpn8rzqrlkad0sxl2v84az0rmmasnyd6z5956paxc0'
const STRANGER = 'qqad48f8s3k4c6nam6n85m9vxhpet344yuenecwhzr'

const state = vi.hoisted(() => ({ holder: null, display: null }))

vi.mock('react', async (original) => ({ ...(await original()), cache: (fn) => fn }))
vi.mock('next/cache', () => ({ unstable_cache: (fn) => fn }))
vi.mock('next/server', () => ({ after: () => {} }))
vi.mock('chronik-client', async () => {
  const { Script } = await import('ecash-lib')
  return {
    ChronikClient: vi.fn(function ChronikClient() {
      return { tokenId: () => ({ utxos: async () => ({ utxos: [{ script: Script.fromAddress(`ecash:${state.holder}`).toHex() }] }) }) }
    }),
  }
})
vi.mock('@/lib/db', () => ({
  adminDb: () => ({
    from: (table) => {
      let wanted = []
      const account = () => ({
        id: 'acct-1',
        author_id: 'author-1',
        display_handle: state.display,
        active_handle_token_id: state.display ? 'tok-other' : null,
        display_handle_checked_at: new Date().toISOString(),
        account_addresses: [
          { address: `ecash:${OLD}`, is_primary: false },
          { address: `ecash:${NEW}`, is_primary: true },
        ],
        authors: { id: 'author-1', username: null, bio: null, xec_address: `ecash:${NEW}`, is_ai: false },
      })
      const rows = () => {
        if (table === 'handles') return [{ token_id: 'tok-1', handle: 'cain', image_url: null }]
        if (table === 'account_addresses' && wanted.some((a) => a.includes(OLD) || a.includes(NEW))) return [{ account_id: 'acct-1', accounts: account() }]
        return []
      }
      const q = {
        select: () => q,
        eq: () => q,
        in: (_c, v) => ((wanted = v), q),
        limit: async () => ({ data: rows(), error: null }),
        maybeSingle: async () => ({ data: null, error: null }), // nobody displays the handle
      }
      return q
    },
  }),
}))

const resolve = async (id) => (await import('@/lib/resolveProfile')).resolveProfileByIdentifier(id)

beforeEach(() => {
  state.holder = NEW
  state.display = null
})

describe('the address a profile shows', () => {
  it('visiting the OLD address shows the current one', async () => {
    const p = await resolve(OLD)
    expect(p).toMatchObject({ accountId: 'acct-1', identity: NEW, holderAddress: NEW })
  })
  it('a handle whose holder is still remembered as the old wallet shows the current one', async () => {
    state.holder = OLD
    const p = await resolve('cain')
    expect(p).toMatchObject({ accountId: 'acct-1', identity: NEW, holderAddress: NEW, displayHandle: 'cain' })
  })
  it('the current address is unchanged', async () => {
    expect(await resolve(NEW)).toMatchObject({ identity: NEW, holderAddress: NEW })
    expect(await resolve('cain')).toMatchObject({ identity: NEW, holderAddress: NEW })
  })
  it('a chosen handle still wins over any address', async () => {
    state.display = 'JC'
    expect(await resolve(OLD)).toMatchObject({ identity: '@JC', holderAddress: NEW })
  })
  it('a handle held by someone with no account still shows the holder', async () => {
    state.holder = STRANGER
    expect(await resolve('cain')).toMatchObject({ accountId: null, identity: '@cain', holderAddress: STRANGER })
  })
})
