// @vitest-environment node
import { describe, it, expect } from 'vitest'
import sharp from 'sharp'
import { animationSheets, pictureTokens, sheetLayout } from '@/lib/animationSheets'
import { animation } from '../helpers/animation'

describe('sheetLayout', () => {
  const SHAPES = [
    [480, 270],
    [270, 480],
    [500, 500],
    [2048, 1024],
    [2048, 30],
    [30, 2048],
    [1, 1],
  ]

  it.each(SHAPES)('caps the cost of a %s×%s animation at any length', (width, height) => {
    for (let frames = 2; frames <= 300; frames++) {
      const { sheets, perSheet, w, h, cols } = sheetLayout(width, height, frames)
      expect(sheets).toBeLessThanOrEqual(4)
      expect(sheets * perSheet).toBeGreaterThanOrEqual(frames)
      const sheetW = cols * (w + 4) - 4
      const sheetH = Math.ceil(perSheet / cols) * (h + 4) - 4
      expect(sheets * pictureTokens(sheetW, sheetH)).toBeLessThanOrEqual(7000)
      expect(Math.max(sheetW, sheetH)).toBeLessThanOrEqual(2576) // never shrunk again by the API
      expect(w <= width && h <= height).toBe(true)
    }
  })

  it('puts up to nine frames on one sheet, at a good size', () => {
    expect(sheetLayout(480, 270, 9)).toMatchObject({ sheets: 1, w: 440, h: 248 })
    expect(sheetLayout(480, 270, 10).sheets).toBe(2)
  })
})

describe('animationSheets', () => {
  it('lays out every frame once, in reading order', async () => {
    // Each frame is its own shade of grey, 12 apart.
    const shades = Array.from({ length: 20 }, (_, i) => i * 12)
    const colours = shades.map((v) => `#${v.toString(16).padStart(2, '0').repeat(3)}`)
    const bytes = await animation(colours, { format: 'webp', width: 30, height: 20 })
    const sheets = await animationSheets(sharp, bytes, { width: 30, height: 20, frames: 20 })
    expect(sheets).toHaveLength(3) // 7 + 7 + 6
    const seen = []
    for (const sheet of sheets) {
      const { data, info } = await sharp(sheet).raw().toBuffer({ resolveWithObject: true })
      for (let y = 10; y < info.height; y += 24) {
        for (let x = 15; x < info.width; x += 34) seen.push(data[(y * info.width + x) * info.channels])
      }
    }
    expect(seen).toHaveLength(20)
    seen.forEach((v, i) => expect(Math.abs(v - shades[i])).toBeLessThanOrEqual(3))
  })

  it('stops rather than check fewer frames than there are', async () => {
    const bytes = await animation(['#ff0000', '#00ff00', '#0000ff'])
    await expect(animationSheets(sharp, bytes, { width: 60, height: 40, frames: 5 })).rejects.toThrow()
  })
})
