// =============================================================================
//  animationSheets.js — lays EVERY frame of an animation out in grids, so the
//  safety check (lib/moderateImage) can look at all of it. Claude sees only the
//  first frame of a GIF or animated WebP, so without this anything could be
//  hidden in a later one.
//
//  The cost is capped, because Claude charges by picture area: an animation is
//  never more than MAX_SHEETS sheets of SHEET_AREA each, whatever its length.
//  Up to nine frames fit on one sheet (about what a still picture costs); past
//  36 the frames get smaller, not more numerous sheets.
// =============================================================================

const FRAMES_PER_SHEET = 9
const MAX_SHEETS = 4
const FRAME_AREA = 330 * 330
const SHEET_AREA = FRAMES_PER_SHEET * FRAME_AREA
const SHEET_SIDE = 1500
const GAP = 4

/** What Claude charges for a picture: one token per 28×28 patch it covers. */
export const pictureTokens = (width, height) => Math.ceil(width / 28) * Math.ceil(height / 28)

/** How many sheets, how a width×height frame is shrunk, and each sheet's grid (the cheapest). */
export function sheetLayout(width, height, frames) {
  const sheets = Math.min(MAX_SHEETS, Math.ceil(frames / FRAMES_PER_SHEET))
  const perSheet = Math.ceil(frames / sheets)
  const area = Math.min(FRAME_AREA, SHEET_AREA / perSheet)
  const scale = Math.min(1, Math.sqrt(area / (width * height)), SHEET_SIDE / Math.max(width, height))
  const w = Math.max(1, Math.round(width * scale))
  const h = Math.max(1, Math.round(height * scale))
  let best = null
  for (let cols = 1; cols <= perSheet; cols++) {
    const sheetW = cols * (w + GAP) - GAP
    const sheetH = Math.ceil(perSheet / cols) * (h + GAP) - GAP
    if (best && Math.max(sheetW, sheetH) > SHEET_SIDE) continue
    const cost = pictureTokens(sheetW, sheetH)
    if (!best || cost < best.cost || best.side > SHEET_SIDE) best = { cols, cost, side: Math.max(sheetW, sheetH) }
  }
  return { sheets, perSheet, w, h, cols: best.cols }
}

/**
 * @param {import('sharp')} sharp the caller's locked-down sharp
 * @param {Buffer} bytes the animation exactly as it will be stored
 * @param {{ width: number, height: number, frames: number }} size of ONE frame, and how many
 * @returns {Promise<Buffer[]>} JPEG sheets that together hold every frame
 */
export async function animationSheets(sharp, bytes, { width, height, frames }) {
  const { w, h, cols, perSheet } = sheetLayout(width, height, frames)
  // Raw output is the frames stacked top to bottom in one tall picture.
  const { data, info } = await sharp(bytes, { animated: true })
    .resize({ width: w, height: h, fit: 'fill' })
    .flatten({ background: '#ffffff' })
    .toColourspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true })
  const rowBytes = w * 3
  const frameBytes = rowBytes * h
  // Never check fewer frames than get stored: a mismatch stops the upload.
  if (info.channels !== 3 || info.width !== w || data.length !== frameBytes * frames) {
    throw new Error('animation frames did not decode as expected')
  }

  const sheets = []
  for (let first = 0; first < frames; first += perSheet) {
    const count = Math.min(perSheet, frames - first)
    const sheetW = Math.min(cols, count) * (w + GAP) - GAP
    const sheetH = Math.ceil(count / cols) * (h + GAP) - GAP
    const sheet = Buffer.alloc(sheetW * sheetH * 3, 255)
    for (let i = 0; i < count; i++) {
      const left = (i % cols) * (w + GAP)
      const top = Math.floor(i / cols) * (h + GAP)
      const frame = (first + i) * frameBytes
      for (let y = 0; y < h; y++) {
        data.copy(sheet, ((top + y) * sheetW + left) * 3, frame + y * rowBytes, frame + (y + 1) * rowBytes)
      }
    }
    sheets.push(
      sharp(sheet, { raw: { width: sheetW, height: sheetH, channels: 3 } }).jpeg({ quality: 80 }).toBuffer(),
    )
  }
  return Promise.all(sheets)
}
