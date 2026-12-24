import { describe, it, expect } from 'vitest'
import { MAX_ZOOM, clampView, cropRect, initialView, panView } from '@/lib/cropSquare'

const WIDE = { w: 3000, h: 1500 }

describe('cropSquare', () => {
  it('starts centered on the largest square that fits', () => {
    expect(cropRect(WIDE, initialView(WIDE))).toEqual({ x: 750, y: 0, side: 1500 })
    expect(cropRect({ w: 800, h: 2000 }, initialView({ w: 800, h: 2000 }))).toEqual({ x: 0, y: 600, side: 800 })
  })

  it('dragging right reveals what is to the left, at the frame’s scale', () => {
    // 1500 photo pixels across a 250px frame = 6 photo pixels per screen pixel.
    const v = panView(WIDE, initialView(WIDE), 50, 0, 250)
    expect(cropRect(WIDE, v)).toEqual({ x: 450, y: 0, side: 1500 })
  })

  it('never lets the frame leave the photo, however far you drag', () => {
    for (const [dx, dy] of [[1e6, 1e6], [-1e6, -1e6], [1e6, -1e6]]) {
      for (const zoom of [1, 2.5, MAX_ZOOM]) {
        const { x, y, side } = cropRect(WIDE, panView(WIDE, { ...initialView(WIDE), zoom }, dx, dy, 240))
        expect(x).toBeGreaterThanOrEqual(0)
        expect(y).toBeGreaterThanOrEqual(0)
        expect(x + side).toBeLessThanOrEqual(WIDE.w)
        expect(y + side).toBeLessThanOrEqual(WIDE.h)
      }
    }
  })

  it('keeps zoom in range, and zooming out pulls the view back inside', () => {
    expect(clampView(WIDE, { cx: 1500, cy: 750, zoom: 99 }).zoom).toBe(MAX_ZOOM)
    expect(clampView(WIDE, { cx: 1500, cy: 750, zoom: 0 }).zoom).toBe(1)
    expect(clampView(WIDE, { cx: 2900, cy: 1400, zoom: 1 })).toEqual({ cx: 2250, cy: 750, zoom: 1 })
  })
})
