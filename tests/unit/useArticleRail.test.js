// @vitest-environment jsdom
// The front page's endless scroll: pages join on at the end, a failed page stops
// and waits to be asked again, and the list and lens survive moving between pages.
import { createElement } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useArticleRail } from '@/components/feed/useArticleRail'
import { forgetRail } from '@/lib/articleRailMemory'

// The rail stripped to what the hook needs (vitest can't parse the JSX in the real
// one, a .js file).
function Rail({ compact = false }) {
  const rail = useArticleRail({ active: true, compact, defaultRange: 'latest' })
  return createElement(
    'div',
    { ref: rail.rootRef },
    createElement(
      'select',
      { value: rail.range, onChange: (e) => rail.changeRange(e.target.value) },
      ['latest', 'all'].map((r) => createElement('option', { key: r, value: r }, r)),
    ),
    rail.lead ? createElement('h1', null, `${rail.lead.label}: ${rail.lead.story.title}`) : null,
    (rail.stories ?? []).map((s) => createElement('p', { key: s.id }, s.title)),
    rail.hasMore
      ? createElement(
          'div',
          { ref: rail.moreRef },
          createElement('button', { onClick: rail.loadMore }, rail.more),
        )
      : null,
  )
}

const TOTAL = 60
const story = (n) => ({ id: `id-${n}`, title: `Story ${n}` })

let observers
let requests
let failNext

// Stand in for "the end of the list scrolled into view".
const reachEnd = async () => {
  const live = observers.filter((o) => o.on)
  await act(async () => {
    live.forEach((o) => o.cb([{ isIntersecting: true }]))
    await vi.advanceTimersByTimeAsync(0)
  })
}
const settle = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))
const titles = () => screen.queryAllByText(/^Story \d+$/).map((el) => el.textContent)
const upTo = (n) => Array.from({ length: n }, (_, i) => `Story ${i + 1}`)

describe('front page endless scroll', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    forgetRail()
    observers = []
    requests = []
    failNext = false
    window.scrollY = 0
    global.IntersectionObserver = class {
      constructor(cb) {
        this.cb = cb
        observers.push(this)
      }
      observe() { this.on = true }
      disconnect() { this.on = false }
    }
    global.fetch = vi.fn(async (url) => {
      const params = new URL(url, 'http://x').searchParams
      requests.push(`${params.get('range')}:${params.get('cursor') ?? 'first'}`)
      if (failNext) {
        failNext = false
        throw new Error('offline')
      }
      const start = Number(params.get('cursor') ?? 0)
      const end = Math.min(start + 25, TOTAL)
      return {
        json: async () => ({
          ok: true,
          stories: Array.from({ length: end - start }, (_, i) => story(start + i + 1)),
          nextCursor: end < TOTAL ? String(end) : null,
          top: start === 0 && params.get('range') === 'latest' ? { id: 'top', title: 'Big one' } : null,
        }),
      }
    })
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('adds the next page each time the end comes into view, and stops at the last', async () => {
    render(createElement(Rail))
    await settle()
    expect(titles()).toEqual(upTo(25))
    await reachEnd()
    expect(titles()).toEqual(upTo(50))
    await reachEnd()
    expect(titles()).toEqual(upTo(60))
    expect(screen.queryByRole('button')).toBeNull()
    await reachEnd()
    expect(requests).toEqual(['latest:first', 'latest:25', 'latest:50'])
  })

  it('stops after a failed page instead of hammering, and the button retries it', async () => {
    render(createElement(Rail))
    await settle()
    failNext = true
    await reachEnd()
    await reachEnd()
    expect(requests).toEqual(['latest:first', 'latest:25'])
    expect(titles()).toEqual(upTo(25))
    fireEvent.click(screen.getByRole('button', { name: 'failed' }))
    await settle()
    expect(titles()).toEqual(upTo(50))
  })

  it('comes back to the same list and lens on the next page', async () => {
    const { unmount } = render(createElement(Rail))
    await settle()
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'all' } })
    await settle()
    await reachEnd()
    unmount()
    render(createElement(Rail))
    expect(titles()).toEqual(upTo(50))
    expect(screen.getByRole('combobox').value).toBe('all')
  })

  it('keeps the top story while scrolling on, and leads with #1 on a most-read list', async () => {
    render(createElement(Rail))
    await settle()
    await reachEnd()
    expect(screen.getByRole('heading').textContent).toBe('Top story: Big one')
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'all' } })
    await settle()
    expect(screen.getByRole('heading').textContent).toBe('Most unlocked of all time: Story 1')
  })

  it('refreshes a long list only once the reader is back at the top', async () => {
    render(createElement(Rail))
    await settle()
    await reachEnd()
    window.scrollY = 2000
    await settle(5 * 60_000)
    expect(titles()).toEqual(upTo(50))
    window.scrollY = 0
    await settle(5 * 60_000)
    expect(titles()).toEqual(upTo(25))
  })

  it('never auto-loads in the compact front page above the feed', async () => {
    render(createElement(Rail, { compact: true }))
    await settle()
    await reachEnd()
    expect(requests).toEqual(['latest:first'])
  })
})
