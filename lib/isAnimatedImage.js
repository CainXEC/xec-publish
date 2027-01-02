// Does this picture file move? Used in the browser before an upload, where a big
// picture is redrawn as a still JPEG: a moving one must never go down that path,
// or it would silently stop moving.

/** Skip a GIF's data sub-blocks (length byte + data, ended by a zero length). */
function skipSubBlocks(b, at) {
  while (at < b.length && b[at] !== 0) at += b[at] + 1
  return at + 1
}

/** Has this GIF at least two frames? Walks the file's blocks, never decodes it. */
function isAnimatedGif(b) {
  // Header (6) + screen descriptor (7), then the optional shared colour table.
  let at = 13 + (b[10] & 0x80 ? 3 * 2 ** ((b[10] & 7) + 1) : 0)
  let frames = 0
  while (at < b.length) {
    if (b[at] === 0x21) {
      at = skipSubBlocks(b, at + 2) // an extension: timing, loop count, comment…
    } else if (b[at] === 0x2c) {
      frames += 1
      if (frames === 2) return true
      const flags = b[at + 9]
      at += 10 + (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0)
      at = skipSubBlocks(b, at + 1)
    } else {
      return false // the end marker, or not a GIF we can follow
    }
  }
  return false
}

const ascii = (b, from, to) => String.fromCharCode(...b.subarray(from, to))

/**
 * Is this an animated GIF or animated WebP?
 * @param {Uint8Array} bytes the whole file
 */
export function isAnimatedImage(bytes) {
  const head = ascii(bytes, 0, 6)
  if (head === 'GIF89a' || head === 'GIF87a') return isAnimatedGif(bytes)
  if (head.startsWith('RIFF') && ascii(bytes, 8, 16) === 'WEBPVP8X') return (bytes[20] & 0x02) !== 0
  return false
}
