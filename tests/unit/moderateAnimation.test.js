// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const create = vi.hoisted(() => vi.fn())
vi.mock('@anthropic-ai/sdk', () => ({
  default: class {
    messages = { create }
  },
}))

import { moderateAnimation, moderateImage, ModerationUnavailableError } from '@/lib/moderateImage'

const says = (obj) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(obj) }] })
const OK = says({ allowed: true, category: 'none', reason: 'fine' })
const no = (category) => says({ allowed: false, category, reason: category })
const jpegs = (n) => Array.from({ length: n }, (_, i) => Buffer.from(`jpeg-${i}`))
const picturesIn = (call) =>
  call[0].messages[0].content.filter((b) => b.type === 'image').map((b) => Buffer.from(b.source.data, 'base64').toString())

describe('moderateAnimation', () => {
  beforeEach(() => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'test')
    create.mockReset().mockResolvedValue(OK)
  })
  afterEach(() => vi.unstubAllEnvs())

  it('looks at every sheet in a single check, so the cost has a ceiling', async () => {
    expect((await moderateAnimation(jpegs(4))).allowed).toBe(true)
    expect(create).toHaveBeenCalledTimes(1)
    expect(picturesIn(create.mock.calls[0])).toEqual(jpegs(4).map(String))
    expect(create.mock.calls[0][0].system).toContain('if any one frame has to be refused, refuse the animation')
  })

  it('refuses what the check refuses', async () => {
    create.mockResolvedValueOnce(no('violence'))
    expect(await moderateAnimation(jpegs(2))).toMatchObject({ allowed: false, category: 'violence' })
  })

  it('never passes an animation it could not check', async () => {
    create.mockRejectedValueOnce(new Error('overloaded'))
    await expect(moderateAnimation(jpegs(2))).rejects.toThrow(ModerationUnavailableError)
    await expect(moderateAnimation([])).rejects.toThrow(ModerationUnavailableError)
  })

  it('still checks an ordinary picture as one picture', async () => {
    await moderateImage(Buffer.from('one'))
    expect(create).toHaveBeenCalledTimes(1)
    expect(picturesIn(create.mock.calls[0])).toEqual(['one'])
    expect(create.mock.calls[0][0].system).toContain('You see one picture.')
  })
})
