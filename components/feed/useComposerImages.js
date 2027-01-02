'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { FEED_IMAGE_MAX } from '@/lib/feedImages'
import { isAnimatedImage } from '@/lib/isAnimatedImage'
import { BIG_GIF_BYTES, PART_BYTES } from '@/lib/bigGif'

// =============================================================================
//  useComposerImages — the pictures attached to one composer (ComposeBox).
//
//  Each picked file is (1) shrunk in the browser when it's big — a phone photo
//  is often 3–10 MB, over Vercel's 4.5 MB request limit — then (2) uploaded to
//  /api/feed/images, which cleans it, runs the safety check and stores it, and
//  answers with the picture's hash. Ready pictures' hashes become the post's
//  [image:<hash>] markers (lib/feedImages). A picture that fails or is refused
//  is dropped from the row and its reason shown, so the composer never holds a
//  picture that can't be posted.
// =============================================================================

const SEND_AS_IS_MAX = 3.5 * 1024 * 1024
const AS_IS_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
const ANIMATED_TYPES = new Set(['image/gif', 'image/webp'])
const MAX_SIDE = 2048

let nextId = 1

/** A picture we could read but won't take; its message is for the writer. */
class PictureRefusedError extends Error {}

/** Load a file into an <img> (browsers apply the photo's rotation flag here). */
function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('decode failed'))
    img.src = url
  })
}

/**
 * The bytes to upload for one picked file: small ordinary pictures go as they
 * are (keeps a PNG's transparency); anything big, or a type the server doesn't
 * take directly, is redrawn at ≤2048px as a JPEG. A GIF that moves is never
 * redrawn (that would leave one still frame): it goes as it is, in pieces if it's
 * big (sendInParts), or is refused. Profile pictures are always still, so there a
 * big one is redrawn like any other picture.
 */
export async function prepareUpload(file, { forProfile = false } = {}) {
  if (file.size <= SEND_AS_IS_MAX && AS_IS_TYPES.has(file.type)) return file
  if (!forProfile && ANIMATED_TYPES.has(file.type) && isAnimatedImage(new Uint8Array(await file.arrayBuffer()))) {
    if (file.size <= BIG_GIF_BYTES) return file
    throw new PictureRefusedError('That GIF is too big (15 MB max). Try a shorter or smaller one.')
  }
  const url = URL.createObjectURL(file)
  try {
    const img = await loadImage(url)
    const w = img.naturalWidth
    const h = img.naturalHeight
    if (!w || !h) throw new Error('empty picture')
    const scale = Math.min(1, MAX_SIDE / Math.max(w, h))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(w * scale))
    canvas.height = Math.max(1, Math.round(h * scale))
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#ffffff' // JPEG has no transparency
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88))
    if (!blob) throw new Error('encode failed')
    return blob
  } finally {
    URL.revokeObjectURL(url)
  }
}

/**
 * The picture files in a paste (or drop): a screenshot, an image copied from a
 * web page or app, or picture files copied in Finder/Explorer. Empty when the
 * clipboard holds no pictures, so ordinary text pastes are left alone.
 */
export function imageFilesFrom(dataTransfer) {
  if (!dataTransfer) return []
  const out = []
  for (const item of Array.from(dataTransfer.items ?? [])) {
    if (item?.kind !== 'file' || !String(item.type).startsWith('image/')) continue
    const file = item.getAsFile?.()
    if (file) out.push(file)
  }
  if (out.length === 0) {
    for (const file of Array.from(dataTransfer.files ?? [])) {
      if (file && String(file.type).startsWith('image/')) out.push(file)
    }
  }
  return out
}

/** Send a GIF too big for one request in pieces, then ask for it to be processed. */
async function sendInParts(file) {
  const id = crypto.randomUUID()
  const count = Math.ceil(file.size / PART_BYTES)
  const sent = await Promise.all(
    Array.from({ length: count }, (_, n) =>
      fetch(`/api/feed/images/part?id=${id}&n=${n}`, {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream' },
        body: file.slice(n * PART_BYTES, (n + 1) * PART_BYTES),
      }),
    ),
  )
  return sent.find((res) => !res.ok) ?? fetch(`/api/feed/images?id=${id}&parts=${count}`, { method: 'POST' })
}

/**
 * Upload ONE picked picture: shrink it if needed, send it to /api/feed/images
 * (which cleans it, runs the safety check and stores it) and resolve to its
 * hash. Throws an Error whose message is ready to show the writer. Shared by
 * the feed/comment composers (useComposerImages), the article editor and, with
 * `forProfile`, the profile-picture card (handle owners only, stored square).
 */
export async function uploadPicture(file, { forProfile = false } = {}) {
  let body
  try {
    body = await prepareUpload(file, { forProfile })
  } catch (err) {
    if (err instanceof PictureRefusedError) throw err
    throw new Error('Use a JPG, PNG, WebP or GIF picture.')
  }
  let res
  try {
    res =
      body.size > PART_BYTES
        ? await sendInParts(body)
        : await fetch(forProfile ? '/api/feed/images?for=profile' : '/api/feed/images', {
            method: 'POST',
            headers: { 'content-type': body.type || 'application/octet-stream' },
            body,
          })
  } catch {
    throw new Error('Network hiccup — try that picture again.')
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok || !data?.ok || !data.hash) {
    throw new Error(data?.error || 'Could not add that picture. Try again.')
  }
  return data.hash
}

export function useComposerImages({ onError } = {}) {
  // [{ id, previewUrl, status: 'uploading' | 'ready', hash }]
  const [items, setItems] = useState([])
  const itemsRef = useRef(items)
  itemsRef.current = items
  const onErrorRef = useRef(onError)
  onErrorRef.current = onError

  // Free the preview object URLs when the composer goes away.
  useEffect(
    () => () => {
      for (const it of itemsRef.current) URL.revokeObjectURL(it.previewUrl)
    },
    [],
  )

  const drop = useCallback((id) => {
    setItems((prev) => {
      const gone = prev.find((it) => it.id === id)
      if (gone) URL.revokeObjectURL(gone.previewUrl)
      return prev.filter((it) => it.id !== id)
    })
  }, [])

  const upload = useCallback(
    async (id, file) => {
      try {
        const hash = await uploadPicture(file)
        setItems((prev) =>
          prev.map((it) => (it.id === id ? { ...it, status: 'ready', hash } : it)),
        )
      } catch (err) {
        drop(id)
        onErrorRef.current?.(err instanceof Error ? err.message : 'Could not add that picture.')
      }
    },
    [drop],
  )

  const addFiles = useCallback(
    (fileList) => {
      const files = Array.from(fileList ?? []).filter((f) => f && f.size > 0)
      if (files.length === 0) return
      const room = FEED_IMAGE_MAX - itemsRef.current.length
      if (room <= 0) {
        onErrorRef.current?.(`Up to ${FEED_IMAGE_MAX} pictures per post.`)
        return
      }
      if (files.length > room) onErrorRef.current?.(`Up to ${FEED_IMAGE_MAX} pictures per post.`)
      const picked = files.slice(0, room).map((file) => ({
        id: nextId++,
        file,
        previewUrl: URL.createObjectURL(file),
        status: 'uploading',
        hash: null,
      }))
      setItems((prev) => [
        ...prev,
        ...picked.map((p) => ({ id: p.id, previewUrl: p.previewUrl, status: p.status, hash: null })),
      ])
      for (const p of picked) void upload(p.id, p.file)
    },
    [upload],
  )

  const clear = useCallback(() => {
    setItems((prev) => {
      for (const it of prev) URL.revokeObjectURL(it.previewUrl)
      return []
    })
  }, [])

  // Hashes in the order the pictures were added. Picking the same picture twice
  // stores (and checks) it once, but it shows — and is paid for — twice.
  const readyHashes = items.filter((it) => it.status === 'ready').map((it) => it.hash)
  const uploading = items.some((it) => it.status === 'uploading')

  return { items, readyHashes, uploading, addFiles, remove: drop, clear, full: items.length >= FEED_IMAGE_MAX }
}
