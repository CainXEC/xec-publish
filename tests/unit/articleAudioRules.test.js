import { describe, it, expect } from 'vitest'
import { articleAudioFeeXec, formatDuration, sampleSeconds } from '@/lib/articleAudioRules'

describe('articleAudioRules', () => {
  it('charges 500 XEC per MB, rounded up, 1,000 at least', () => {
    expect(articleAudioFeeXec(200_000)).toBe(1000)
    expect(articleAudioFeeXec(2_000_000)).toBe(1000)
    expect(articleAudioFeeXec(4_800_000)).toBe(2500)
    expect(articleAudioFeeXec(19_200_000)).toBe(10_000)
    expect(articleAudioFeeXec(null)).toBe(1000)
  })

  it('samples 30 seconds, but never more than half', () => {
    expect(sampleSeconds(600)).toBe(30)
    expect(sampleSeconds(40)).toBe(20)
  })

  it('writes lengths like a clock', () => {
    expect(formatDuration(75)).toBe('1:15')
    expect(formatDuration(3725)).toBe('1:02:05')
  })
})
