// =============================================================================
//  articleAudio.js — an article's recording: storage + the article_audio table.
//  Server-only (sql/article_audio.sql has the overview).
//
//  Every function takes the service-role client, so callers own the auth: check
//  the post belongs to the session's author before changing anything.
//
//  The bucket is private. Never send a link to a file (signed or not) to a
//  browser: readers get the sound only through app/api/posts/audio, which checks
//  them on every request.
// =============================================================================

import { articleAudioFeeXec } from './articleAudioRules'

export const ARTICLE_AUDIO_BUCKET = 'article-audio'

// About two minutes of sound at 128 kbps.
const PIECE_BYTES = 2 * 1024 * 1024

/**
 * A player's Range header, cut down to one piece so each request stays short; the
 * player comes back for the next. Null when it asked for no particular part.
 */
export function clampRange(header) {
  const m = /^bytes=(\d+)-(\d*)$/.exec(header ?? '')
  if (!m) return null
  const start = Number(m[1])
  const last = start + PIECE_BYTES - 1
  return `bytes=${start}-${m[2] ? Math.min(Number(m[2]), last) : last}`
}

const COLUMNS = 'id, post_id, status, paid, filename, bytes, duration_s'

export const audioPath = (row) => `${row.post_id}/${row.id}.mp3`
export const samplePath = (row) => `${row.post_id}/${row.id}-sample.mp3`

/** The table hasn't been created yet (sql/article_audio.sql not run). */
const tableMissing = (error) => error?.code === 'PGRST205' || error?.code === '42P01'

async function newestReady(db, postId, paidOnly) {
  let q = db.from('article_audio').select(COLUMNS).eq('post_id', postId).eq('status', 'ready')
  if (paidOnly) q = q.eq('paid', true)
  const { data, error } = await q.order('created_at', { ascending: false }).limit(1).maybeSingle()
  if (error && !tableMissing(error)) throw new Error(`article_audio: ${error.message}`)
  return data ?? null
}

/** The recording readers get (paid for), or null. Throws if the lookup fails. */
export const paidAudio = (db, postId) => newestReady(db, postId, true)

/** The author's latest recording, paid for or not. Throws if the lookup fails. */
export const latestAudio = (db, postId) => newestReady(db, postId, false)

/** The latest recording if it still has to be paid for, else null. */
export async function unpaidAudio(db, postId) {
  const row = await latestAudio(db, postId)
  return row && !row.paid ? row : null
}

/** What an unpaidAudio() result adds to the publish payment. Priced from the size
 *  the server measured, never the one the browser claimed. */
export const unpaidAudioFee = (row) => (row ? articleAudioFeeXec(row.bytes) : 0)

/** Delete recordings, files first so a failure never leaves a file with no row. */
export async function deleteAudio(db, rows) {
  if (!rows?.length) return
  const { error } = await db.storage
    .from(ARTICLE_AUDIO_BUCKET)
    .remove(rows.flatMap((r) => [audioPath(r), samplePath(r)]))
  if (error) throw new Error(`article-audio remove: ${error.message}`)
  const { error: rowErr } = await db
    .from('article_audio')
    .delete()
    .in('id', rows.map((r) => r.id))
  if (rowErr) throw new Error(`article_audio delete: ${rowErr.message}`)
}

/** Every recording row on these posts (any state). */
export async function audioRowsForPosts(db, postIds) {
  if (!postIds.length) return []
  const { data, error } = await db.from('article_audio').select(COLUMNS).in('post_id', postIds)
  if (error && !tableMissing(error)) throw new Error(`article_audio: ${error.message}`)
  return data ?? []
}

/** Best-effort cleanup of every row on a post except `keepId`. `unpaidOnly`
 *  spares the paid recording readers are still hearing. */
export async function dropOtherAudio(db, postId, keepId, { unpaidOnly = false } = {}) {
  try {
    const rows = await audioRowsForPosts(db, [postId])
    await deleteAudio(db, rows.filter((r) => r.id !== keepId && !(unpaidOnly && r.paid)))
  } catch (err) {
    console.error('[article-audio] cleanup failed:', err.message)
  }
}

/** What the editor may know about a recording. */
export function editorAudio(row) {
  return row
    ? {
        id: row.id,
        filename: row.filename,
        durationS: row.duration_s,
        paid: row.paid === true,
        feeXec: articleAudioFeeXec(row.bytes),
      }
    : null
}
