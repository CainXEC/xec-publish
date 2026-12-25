import { describe, expect, it } from 'vitest'
import { avatarRef, isAvatarShape, parseAvatarRef } from '@/lib/avatarRef'

const HASH = 'a1'.repeat(32)

describe('avatarRef', () => {
  it('carries the shape along with the picture, there and back', () => {
    for (const shape of ['circle', 'square']) {
      expect(parseAvatarRef(avatarRef({ avatar_hash: HASH, avatar_shape: shape }))).toEqual({ hash: HASH, shape })
    }
  })

  it('is just the hash for a circle, so nothing changes for existing pictures', () => {
    expect(avatarRef({ avatar_hash: HASH, avatar_shape: 'circle' })).toBe(HASH)
    expect(avatarRef({ avatar_hash: HASH })).toBe(HASH)
  })

  it('is null without a picture, whatever the shape', () => {
    expect(avatarRef({ avatar_hash: null, avatar_shape: 'square' })).toBeNull()
    expect(avatarRef(null)).toBeNull()
  })

  it('reads anything that is not a picture as no picture', () => {
    for (const bad of [null, undefined, '', '.square', `${HASH}.hexagon`, `${HASH}.square.square`, 'x'.repeat(64), 42]) {
      expect(parseAvatarRef(bad)).toBeNull()
    }
  })

  it('knows the two shapes', () => {
    expect(isAvatarShape('circle')).toBe(true)
    expect(isAvatarShape('square')).toBe(true)
    expect(isAvatarShape('hexagon')).toBe(false)
    expect(isAvatarShape(undefined)).toBe(false)
  })
})
