// =============================================================================
//  mp3.js — just enough MP3 to check an upload, time it, and cut its opening.
//
//  An MP3 is a run of small self-contained frames (~26 ms each), so a sample is
//  simply the first N frames: no decoder or ffmpeg needed on the server.
// =============================================================================

const KBPS_V1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
const KBPS_V2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]
const RATES = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] }

/** The Layer III frame starting at `i`, or null. */
function frameAt(buf, i) {
  if (i + 4 > buf.length || buf[i] !== 0xff || (buf[i + 1] & 0xe0) !== 0xe0) return null
  const version = (buf[i + 1] >> 3) & 3 // 3 = MPEG1, 2 = MPEG2, 0 = MPEG2.5
  if (version === 1 || ((buf[i + 1] >> 1) & 3) !== 1) return null
  const kbps = (version === 3 ? KBPS_V1 : KBPS_V2)[buf[i + 2] >> 4]
  const rate = RATES[version][(buf[i + 2] >> 2) & 3]
  if (!kbps || !rate) return null
  const padding = (buf[i + 2] >> 1) & 1
  const samples = version === 3 ? 1152 : 576
  return { size: Math.floor((samples * 125 * kbps) / rate) + padding, seconds: samples / rate }
}

/** Length of an ID3v2 tag (title, cover art…) at the start of the file. */
function id3Size(buf) {
  if (buf.length < 10 || buf.toString('latin1', 0, 3) !== 'ID3') return 0
  const size = (buf[6] << 21) | (buf[7] << 14) | (buf[8] << 7) | buf[9]
  return 10 + size + (buf[5] & 0x10 ? 10 : 0)
}

/** A leading info frame holds the WHOLE file's length, not sound. */
function isInfoFrame(buf, i, size) {
  const head = buf.toString('latin1', i, i + Math.min(size, 64))
  return head.includes('Xing') || head.includes('Info') || head.includes('VBRI')
}

/**
 * Check an MP3 and measure it.
 * @param {Buffer} buf
 * @returns {{ durationS: number, cut: (seconds: number) => Buffer } | null}
 *   null when it isn't an MP3 we can play. `cut` returns the opening `seconds`,
 *   without the file's tags or its info frame.
 */
export function readMp3(buf) {
  const begin = id3Size(buf)
  const frames = [] // [offset, size, seconds]
  let i = begin
  let sound = 0
  let durationS = 0
  while (i + 4 <= buf.length) {
    const f = frameAt(buf, i)
    // Between two known frames one header is enough; after a gap, ask for the
    // next header too, so stray bytes don't pass for a frame.
    const last = frames[frames.length - 1]
    const inStep = last && last[0] + last[1] === i
    if (!f || i + f.size > buf.length || (!inStep && !frameAt(buf, i + f.size))) {
      i++
      continue
    }
    sound += f.size
    if (frames.length || !isInfoFrame(buf, i, f.size)) {
      frames.push([i, f.size, f.seconds])
      durationS += f.seconds
    }
    i += f.size
  }
  // Mostly frames, or it's some other file that happened to contain a few.
  if (durationS < 1 || sound < (buf.length - begin) * 0.8) return null

  return {
    durationS,
    cut(seconds) {
      const parts = []
      let t = 0
      for (const [at, size, s] of frames) {
        if (t + s > seconds) break
        parts.push(buf.subarray(at, at + size))
        t += s
      }
      return Buffer.concat(parts)
    },
  }
}
