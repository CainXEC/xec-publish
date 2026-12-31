import { describe, it, expect } from 'vitest'
import { readMp3 } from '@/lib/mp3'

// MPEG1 Layer III, 128 kbps, 44.1 kHz: 417-byte frames of 1152 samples.
const FRAME_S = 1152 / 44100
function frame(text = '') {
  const f = Buffer.alloc(417)
  f.set([0xff, 0xfb, 0x90, 0x00])
  f.write(text, 36, 'latin1')
  return f
}
const frames = (n) => Buffer.concat(Array.from({ length: n }, () => frame()))
// An ID3 tag with 300 bytes of junk that looks a little like a frame.
const id3 = Buffer.concat([Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 2, 44]), Buffer.alloc(300, 0xff)])

describe('readMp3', () => {
  it('measures the sound, skipping the tag and the info frame', () => {
    const mp3 = readMp3(Buffer.concat([id3, frame('Xing'), frames(400)]))
    expect(mp3.durationS).toBeCloseTo(400 * FRAME_S, 5)
  })

  it('cuts the opening on a frame boundary, without the info frame', () => {
    const cut = readMp3(Buffer.concat([id3, frame('Info'), frames(400)])).cut(3)
    expect(cut.length).toBe(Math.floor(3 / FRAME_S) * 417)
    expect(cut.includes('Info')).toBe(false)
    expect(readMp3(cut).durationS).toBeLessThanOrEqual(3)
  })

  it('refuses files that are not MP3s', () => {
    expect(readMp3(Buffer.alloc(0))).toBeNull()
    expect(readMp3(Buffer.from('RIFF....WAVEfmt '.repeat(500)))).toBeNull()
    expect(readMp3(Buffer.concat([Buffer.alloc(100_000, 7), frames(50)]))).toBeNull()
  })
})
