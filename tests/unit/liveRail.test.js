// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  isLiveRailOpen,
  liveRailInitScript,
  setLiveRailOpen,
  subscribeLiveRail,
} from '@/lib/liveRail'

const runInit = () => new Function(liveRailInitScript)()
const reload = () => document.documentElement.removeAttribute('data-live-rail')

describe('live rail open/closed', () => {
  beforeEach(() => {
    localStorage.clear()
    reload()
  })
  afterEach(() => vi.restoreAllMocks())

  it('starts closed', () => {
    runInit()
    expect(isLiveRailOpen()).toBe(false)
  })

  it('stays open across a reload once opened', () => {
    setLiveRailOpen(true)
    reload()
    expect(isLiveRailOpen()).toBe(false)
    runInit()
    expect(isLiveRailOpen()).toBe(true)
  })

  it('stays closed across a reload once closed again', () => {
    setLiveRailOpen(true)
    setLiveRailOpen(false)
    expect(isLiveRailOpen()).toBe(false)
    runInit()
    expect(isLiveRailOpen()).toBe(false)
  })

  it('tells subscribers about every change, until they unsubscribe', () => {
    const seen = []
    const stop = subscribeLiveRail(() => seen.push(isLiveRailOpen()))
    setLiveRailOpen(true)
    setLiveRailOpen(false)
    stop()
    setLiveRailOpen(true)
    expect(seen).toEqual([true, false])
  })

  it('still toggles when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    setLiveRailOpen(true)
    expect(isLiveRailOpen()).toBe(true)
  })
})
