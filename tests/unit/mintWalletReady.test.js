// @vitest-environment node
// Nobody is asked to pay for a handle unless the mint wallet's words match its
// address and that wallet really holds unminted handles.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const chain = vi.hoisted(() => ({ utxos: vi.fn() }))
vi.mock('chronik-client', () => ({
  ChronikClient: class {
    address(address) {
      return { utxos: () => chain.utxos(address) }
    }
  },
}))

// A public sample phrase, worthless by design.
const WORDS = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const ADDRESS = 'ecash:qrwzys2q6xq98vwz0kjn6ulu5m6yljr5fyc909kalg'
const OTHER = 'ecash:qpyhs97zw4jvzm50flmrggdu9ksjfn86lymq640z2s'
const GROUP = 'aa'.repeat(32)

const slots = { token: { tokenId: GROUP, isMintBaton: false, atoms: 9605n } }
const baton = { token: { tokenId: GROUP, isMintBaton: true, atoms: 0n } }
const otherToken = { token: { tokenId: 'bb'.repeat(32), isMintBaton: false, atoms: 5n } }
const plainXec = { sats: 500000n }

let errors
const ready = async (env = {}) => {
  vi.stubEnv('MINT_PAYMENT_ADDRESS', ADDRESS)
  vi.stubEnv('MINT_WALLET_MNEMONIC', WORDS)
  vi.stubEnv('MINT_WALLET_SK', '')
  vi.stubEnv('GROUP_TOKEN_ID', GROUP)
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v)
  const { mintWalletReady } = await import('@/lib/mintWalletReady')
  return mintWalletReady
}

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers()
  chain.utxos.mockReset().mockResolvedValue({ utxos: [plainXec, otherToken, slots, baton] })
  errors = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('mintWalletReady', () => {
  it('says yes when the words match and the wallet holds handles', async () => {
    expect(await (await ready())()).toBe(true)
    expect(chain.utxos).toHaveBeenCalledWith(ADDRESS)
    expect(errors).not.toHaveBeenCalled()
  })

  it('forgives stray spaces, line breaks and capitals from pasting', async () => {
    const pasted = `  ${WORDS.toUpperCase().replace(' ', '\n  ')} \n`
    expect(await (await ready({ MINT_WALLET_MNEMONIC: pasted, MINT_PAYMENT_ADDRESS: ` ${ADDRESS}\n` }))()).toBe(true)
  })

  it("says no when the words open a different wallet", async () => {
    expect(await (await ready({ MINT_PAYMENT_ADDRESS: OTHER }))()).toBe(false)
    expect(chain.utxos).not.toHaveBeenCalled()
  })

  it('says no when a leftover private key overrides the words', async () => {
    expect(await (await ready({ MINT_WALLET_SK: '11'.repeat(32) }))()).toBe(false)
  })

  it('says no when words and address agree but the wallet was emptied', async () => {
    chain.utxos.mockResolvedValue({ utxos: [plainXec, otherToken] })
    expect(await (await ready())()).toBe(false)
    chain.utxos.mockResolvedValue({ utxos: [baton] })
    expect(await (await ready())()).toBe(false)
  })

  it.each(['MINT_PAYMENT_ADDRESS', 'MINT_WALLET_MNEMONIC', 'GROUP_TOKEN_ID'])('says no without %s', async (name) => {
    expect(await (await ready({ [name]: '' }))()).toBe(false)
  })

  it('says no when the chain cannot be read, then recovers by itself', async () => {
    chain.utxos.mockRejectedValueOnce(new Error('offline'))
    const check = await ready()
    expect(await check()).toBe(false)
    expect(await check()).toBe(true)
  })

  it('reuses a good answer for a minute, then looks again', async () => {
    const check = await ready()
    await check()
    await check()
    expect(chain.utxos).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(61_000)
    chain.utxos.mockResolvedValue({ utxos: [] })
    expect(await check()).toBe(false)
    expect(chain.utxos).toHaveBeenCalledTimes(2)
  })

  it('never writes the words or key to the logs', async () => {
    await (await ready({ MINT_PAYMENT_ADDRESS: OTHER }))()
    await (await ready({ MINT_WALLET_SK: 'nothex-secret' }))()
    const logged = JSON.stringify(errors.mock.calls)
    expect(errors).toHaveBeenCalled()
    expect(logged).not.toContain('abandon')
    expect(logged).not.toContain('nothex')
  })
})
