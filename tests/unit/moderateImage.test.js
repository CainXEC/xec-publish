import { describe, it, expect } from 'vitest'
import { verdictFromMessage, ModerationUnavailableError } from '@/lib/moderateImage'

const reply = (obj, stop_reason = 'end_turn') => ({
  stop_reason,
  content: [
    { type: 'thinking', thinking: '' },
    { type: 'text', text: JSON.stringify(obj) },
  ],
})

describe('verdictFromMessage', () => {
  it('passes an allowed picture', () => {
    expect(verdictFromMessage(reply({ allowed: true, category: 'none', reason: 'a chart' }))).toEqual({
      allowed: true,
      category: 'none',
      reason: 'a chart',
    })
  })

  it('refuses with the category the check named', () => {
    const v = verdictFromMessage(reply({ allowed: false, category: 'sexual', reason: 'nudity' }))
    expect(v.allowed).toBe(false)
    expect(v.category).toBe('sexual')
  })

  it('treats "allowed" with a bad category as refused (belt and braces)', () => {
    const v = verdictFromMessage(reply({ allowed: true, category: 'violence', reason: 'gore' }))
    expect(v.allowed).toBe(false)
    expect(v.category).toBe('violence')
  })

  it('refuses when the model declines to look', () => {
    const v = verdictFromMessage({ stop_reason: 'refusal', content: [] })
    expect(v.allowed).toBe(false)
    expect(v.category).toBe('refused')
  })

  it('fails closed on anything it cannot read', () => {
    expect(() => verdictFromMessage({ stop_reason: 'max_tokens', content: [] })).toThrow(ModerationUnavailableError)
    expect(() => verdictFromMessage({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'yes' }] })).toThrow(
      ModerationUnavailableError,
    )
    expect(() => verdictFromMessage(reply({ allowed: 'yes', category: 'none', reason: '' }))).toThrow(
      ModerationUnavailableError,
    )
    expect(() => verdictFromMessage(reply({ allowed: true, category: 'weird', reason: '' }))).toThrow(
      ModerationUnavailableError,
    )
  })
})
