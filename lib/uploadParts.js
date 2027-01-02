// =============================================================================
//  uploadParts.js — a GIF too big for one request arrives in pieces.
//
//  Vercel refuses any request over 4.5 MB, and GIFs often are. The browser
//  (components/feed/useComposerImages) cuts one into ≤4 MB parts and sends each
//  to /api/feed/images/part, which keeps them here; /api/feed/images then joins
//  them, deletes them, and carries on as with any other picture.
//
//  Parts wait in a PRIVATE bucket (sql/upload_parts.sql): nothing in it has been
//  safety-checked, so it must never be public. They are named after the account
//  that sent them, so one account can't touch another's.
// =============================================================================

import { MAX_PARTS } from './bigGif'

export const UPLOAD_PARTS_BUCKET = 'upload-parts'

// Uploads that were never finished are cleared the next time the account sends one.
const STALE_MS = 10 * 60 * 1000
// Room for four GIFs on their way at once. This is the brake on filling the bucket.
const MAX_WAITING = 4 * MAX_PARTS

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export const isUploadId = (id) => typeof id === 'string' && UUID_RE.test(id)
const partPath = (accountId, id, n) => `${accountId}/${id}-${n}`

/**
 * Keep one part until the rest arrive.
 * @returns {Promise<'ok' | 'busy'>} 'busy' when too many are already waiting
 */
export async function savePart(storage, accountId, id, n, bytes) {
  const bucket = storage.from(UPLOAD_PARTS_BUCKET)
  const { data: waiting, error: listErr } = await bucket.list(accountId, { limit: 100 })
  if (listErr) throw new Error(`list: ${listErr.message}`)
  const isStale = (f) => Date.now() - Date.parse(f.created_at) > STALE_MS
  const stale = waiting.filter(isStale)
  if (stale.length > 0) await bucket.remove(stale.map((f) => `${accountId}/${f.name}`))
  if (waiting.length - stale.length >= MAX_WAITING) return 'busy'

  const { error } = await bucket.upload(partPath(accountId, id, n), bytes, {
    contentType: 'application/octet-stream',
    upsert: true,
  })
  if (error) throw new Error(`save: ${error.message}`)
  return 'ok'
}

/**
 * Put the parts back together. They are deleted whether or not that works.
 * @returns {Promise<Buffer>}
 */
export async function joinParts(storage, accountId, id, count) {
  const bucket = storage.from(UPLOAD_PARTS_BUCKET)
  const paths = Array.from({ length: count }, (_, n) => partPath(accountId, id, n))
  try {
    return Buffer.concat(
      await Promise.all(
        paths.map(async (path) => {
          const { data, error } = await bucket.download(path)
          if (error) throw new Error(`read: ${error.message}`)
          return Buffer.from(await data.arrayBuffer())
        }),
      ),
    )
  } finally {
    const { error } = await bucket.remove(paths)
    if (error) console.error('[upload-parts] could not clear parts:', error.message)
  }
}
