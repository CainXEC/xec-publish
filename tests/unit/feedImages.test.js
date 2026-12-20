import { describe, it, expect } from 'vitest'
import {
  imageMarker,
  extractImageHashes,
  countImageMarkers,
  imageHashesForPost,
  stripImageMarkers,
  labelImageMarkers,
  withImageMarkers,
  feedImageUrl,
  FEED_IMAGE_MAX,
} from '@/lib/feedImages'

const H = (c) => c.repeat(64)
const A = H('a')
const B = H('b')
const C = H('c')
const D = H('d')
const E = H('e')

describe('feedImages markers', () => {
  it('builds a marker only from a real sha256 hex', () => {
    expect(imageMarker(A)).toBe(`[image:${A}]`)
    expect(() => imageMarker('nope')).toThrow()
    expect(() => imageMarker(A.toUpperCase())).toThrow()
  })

  it('withImageMarkers puts each picture on its own line after a blank line', () => {
    expect(withImageMarkers('hello', [A, B])).toBe(`hello\n\n[image:${A}]\n[image:${B}]`)
    expect(withImageMarkers('', [A])).toBe(`[image:${A}]`)
    expect(withImageMarkers('hello', [])).toBe('hello')
    expect(withImageMarkers('hello', ['junk', A])).toBe(`hello\n\n[image:${A}]`)
  })

  it('extracts hashes in order, repeats kept, at most 4', () => {
    const text = withImageMarkers('x', [A, B, A, C, D, E])
    expect(extractImageHashes(text)).toEqual([A, B, A, C])
    expect(extractImageHashes(text)).toHaveLength(FEED_IMAGE_MAX)
    expect(extractImageHashes(withImageMarkers('', [A, A, A, A]))).toEqual([A, A, A, A])
    expect(countImageMarkers(text)).toBe(6)
    expect(extractImageHashes('no pictures')).toEqual([])
    expect(extractImageHashes(null)).toEqual([])
  })

  it('ignores look-alikes that are not exact markers', () => {
    expect(extractImageHashes(`[image:${A.slice(1)}]`)).toEqual([])
    expect(extractImageHashes(`[image:${A.toUpperCase()}]`)).toEqual([])
    expect(extractImageHashes(`[img:${A}]`)).toEqual([])
  })

  it('a deleted post shows no pictures', () => {
    const content = withImageMarkers('hi', [A])
    expect(imageHashesForPost({ content })).toEqual([A])
    expect(imageHashesForPost({ content, deleted: true })).toEqual([])
    expect(imageHashesForPost(null)).toEqual([])
  })

  it('strips markers back to exactly the written text', () => {
    expect(stripImageMarkers(withImageMarkers('hello\nworld', [A, B]))).toBe('hello\nworld')
    expect(stripImageMarkers(withImageMarkers('', [A]))).toBe('')
    expect(stripImageMarkers('untouched  text  ')).toBe('untouched  text  ')
  })

  it('labels markers for text-only surfaces', () => {
    expect(labelImageMarkers(withImageMarkers('look', [A, B]))).toBe('look\n\n[picture]\n[picture]')
    expect(labelImageMarkers('plain')).toBe('plain')
  })

  it('points at the public feed-images bucket', () => {
    const prev = process.env.NEXT_PUBLIC_SUPABASE_URL
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co/'
    expect(feedImageUrl(A)).toBe(`https://proj.supabase.co/storage/v1/object/public/feed-images/${A}.webp`)
    process.env.NEXT_PUBLIC_SUPABASE_URL = prev
  })
})
