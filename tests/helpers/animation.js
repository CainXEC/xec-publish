import sharp from 'sharp'

/**
 * A small animation, one solid colour per frame.
 * @param {string[]} colours e.g. ['#ff0000', '#00ff00']
 */
export async function animation(
  colours,
  { format = 'gif', width = 60, height = 40, delay = 80, loop = 0, exif = false } = {},
) {
  const frames = colours.map((hex) => {
    const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
    return Buffer.alloc(width * height * 3, Buffer.from(rgb))
  })
  let img = sharp(Buffer.concat(frames), {
    raw: { width, height: height * colours.length, channels: 3, pageHeight: height },
  })
  if (exif) img = img.withExif({ IFD0: { Make: 'TestPhone', Copyright: 'private' } })
  return img.toFormat(format, { delay: colours.map(() => delay), loop, ...(format === 'webp' && { lossless: true }) }).toBuffer()
}

/** The same GIF with its frames played in this order, repeats and all. */
export function reorderGif(gif, order) {
  const starts = []
  for (let i = 0; i < gif.length - 2; i++) {
    if (gif[i] === 0x21 && gif[i + 1] === 0xf9 && gif[i + 2] === 4) starts.push(i)
  }
  const frame = (i) => gif.subarray(starts[i], starts[i + 1] ?? gif.length - 1)
  return Buffer.concat([gif.subarray(0, starts[0]), ...order.map(frame), gif.subarray(gif.length - 1)])
}
