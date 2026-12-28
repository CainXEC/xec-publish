import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

// Two handle pages: /marketplace is where anyone mints one, /claim-handle is the
// grandfathered-author claim, which needs a one-time code ordinary users don't have.
import { MINT_HANDLE_PATH, CLAIM_HANDLE_PATH } from '@/lib/handleRoutes'

it('the mint flow is not the grandfather claim', () => {
  expect(MINT_HANDLE_PATH).toBe('/marketplace')
  expect(MINT_HANDLE_PATH).not.toBe(CLAIM_HANDLE_PATH)
})

// Nothing in the UI links to the grandfather claim page: its audience reaches it
// from the private message that carried their claim code, never from a button.
// (A source scan, because vitest here can't parse JSX inside .js components.)
describe('no UI link to /claim-handle', () => {
  const ROOT = path.resolve(__dirname, '../..')
  const files = (dir) =>
    readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
      const rel = path.join(dir, e.name)
      if (e.isDirectory()) return files(rel)
      return /\.(jsx?|tsx?)$/.test(e.name) ? [rel] : []
    })

  it('no component or page links to the claim page', () => {
    const offenders = [...files('components'), ...files('app')].filter((f) =>
      /["'`]\/claim-handle/.test(readFileSync(path.join(ROOT, f), 'utf8')),
    )
    expect(offenders).toEqual([])
  })

  it('nothing offers a handle for POW', () => {
    const offenders = [...files('components'), ...files('app')].filter((f) =>
      /pay=pow|Pay with POW|POW mints (a|your)/i.test(readFileSync(path.join(ROOT, f), 'utf8')),
    )
    expect(offenders).toEqual([])
  })

  it('the post-gift button opens in a new tab, so the feed stays put', () => {
    const src = readFileSync(path.join(ROOT, 'components/onboarding/StarterXecCard.js'), 'utf8')
    expect(src).toMatch(/<Link[^>]*target="_blank"[^>]*>\s*Set up your Pocket/)
  })
})
