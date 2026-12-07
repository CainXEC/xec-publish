// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  revealDistance,
  revealComposer,
  holdKeyboardRoom,
  releaseKeyboardRoom,
} from '@/lib/keyboardReveal'

// Numbers from the bug recording (iPhone, keyboard up): ~383px visible.
const view = { viewTop: 0, viewBottom: 383, scrollRoom: 1000 }

describe('revealDistance', () => {
  it('scrolls just enough to clear the keyboard', () => {
    expect(revealDistance({ ...view, boxTop: 240, boxBottom: 400 })).toBe(29)
  })

  it('does nothing once clear, so repeated calls settle', () => {
    expect(revealDistance({ ...view, boxTop: 211, boxBottom: 371 })).toBe(0)
  })

  it('never scrolls the box DOWN', () => {
    expect(revealDistance({ ...view, boxTop: 10, boxBottom: 900 })).toBe(0)
    expect(revealDistance({ ...view, boxTop: 240, boxBottom: 400, scrollRoom: -50 })).toBe(0)
  })

  it('stops before the text slides under the sticky header', () => {
    expect(revealDistance({ ...view, boxTop: 100, boxBottom: 800 })).toBe(28)
  })

  it('stays within the room left to scroll', () => {
    expect(revealDistance({ ...view, boxTop: 240, boxBottom: 400, scrollRoom: 10 })).toBe(10)
  })
})

describe('on iOS', () => {
  let box, end
  const rect = (el, top, bottom) => { el.getBoundingClientRect = () => ({ top, bottom }) }

  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('CSS', { supports: () => true })
    vi.stubGlobal('visualViewport', { offsetTop: 0, height: 383 })
    vi.stubGlobal('screen', { height: 874 })
    window.scrollBy = vi.fn()
    box = document.body.appendChild(document.createElement('textarea'))
    end = document.body.appendChild(document.createElement('div'))
    end.scrollIntoView = vi.fn()
    rect(box, 240, 320)
    rect(end, 400, 400)
  })
  afterEach(() => {
    box.remove()
    end.remove()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
  const docHeight = (h) =>
    Object.defineProperty(document.documentElement, 'scrollHeight', { value: h, configurable: true })

  it('scrolls the window up by the measured distance, never scrollIntoView', () => {
    docHeight(5000)
    revealComposer(box, end)
    expect(window.scrollBy).toHaveBeenCalledWith({ top: 29, behavior: 'auto' })
    expect(end.scrollIntoView).not.toHaveBeenCalled()
  })

  it('leaves the page alone at its end, where iOS would clamp it back down (the jump)', () => {
    docHeight(800)
    revealComposer(box, end)
    expect(window.scrollBy).not.toHaveBeenCalled()
  })

  it('lends spare room until the last composer lets go', () => {
    holdKeyboardRoom('a')
    holdKeyboardRoom('b')
    releaseKeyboardRoom('a')
    vi.runAllTimers()
    expect(document.body.style.paddingBottom).toBe('75vh')
    releaseKeyboardRoom('b')
    expect(document.body.style.paddingBottom).toBe('75vh') // still there mid-tap
    vi.runAllTimers()
    expect(document.body.style.paddingBottom).toBe('')
  })
})

describe('off iOS', () => {
  it('keeps using scrollIntoView and never pads the page', () => {
    vi.stubGlobal('CSS', { supports: () => false })
    vi.stubGlobal('visualViewport', { offsetTop: 0, height: 383 })
    const end = document.createElement('div')
    end.scrollIntoView = vi.fn()
    revealComposer(document.createElement('textarea'), end, { smooth: true })
    expect(end.scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'end' })
    holdKeyboardRoom('x')
    expect(document.body.style.paddingBottom).toBe('')
    vi.unstubAllGlobals()
  })
})
