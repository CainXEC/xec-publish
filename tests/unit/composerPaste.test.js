import { describe, it, expect } from 'vitest'
import { imageFilesFrom } from '@/components/feed/useComposerImages'

const file = (type, name = 'x') => ({ type, name, size: 10 })
const item = (kind, type, f) => ({ kind, type, getAsFile: () => f ?? null })

describe('imageFilesFrom (pasting pictures into the composer)', () => {
  it('picks the picture out of a screenshot paste', () => {
    const shot = file('image/png', 'image.png')
    expect(imageFilesFrom({ items: [item('file', 'image/png', shot)] })).toEqual([shot])
  })

  it('takes several copied picture files, and skips non-pictures', () => {
    const a = file('image/jpeg')
    const b = file('image/heic')
    const pdf = file('application/pdf')
    const got = imageFilesFrom({
      items: [
        item('string', 'text/plain'),
        item('file', 'image/jpeg', a),
        item('file', 'application/pdf', pdf),
        item('file', 'image/heic', b),
      ],
    })
    expect(got).toEqual([a, b])
  })

  it('leaves ordinary text pastes alone', () => {
    expect(imageFilesFrom({ items: [item('string', 'text/plain'), item('string', 'text/html')] })).toEqual([])
    expect(imageFilesFrom(null)).toEqual([])
    expect(imageFilesFrom({})).toEqual([])
  })

  it('falls back to .files when the browser gives no items', () => {
    const a = file('image/gif')
    expect(imageFilesFrom({ files: [a, file('text/plain')] })).toEqual([a])
  })
})
