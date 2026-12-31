export const runtime = 'nodejs'
// Fetching + reading a 50 MB file takes a few seconds.
export const maxDuration = 60

import { NextResponse } from 'next/server'
import { adminDb } from '@/lib/db'
import { getAuthedAccount } from '@/lib/authHelpers'
import {
  ARTICLE_AUDIO_BUCKET,
  audioPath,
  deleteAudio,
  dropOtherAudio,
  editorAudio,
  samplePath,
} from '@/lib/articleAudio'
import { sampleSeconds } from '@/lib/articleAudioRules'
import { readMp3 } from '@/lib/mp3'

const fail = (status, error) => NextResponse.json({ ok: false, error }, { status })

// POST /api/article-audio/finish { id } — the file is in storage: check it really
// is an MP3, measure it, cut the sample, and make it the article's recording.
// The upload link can't overwrite an existing file, so what's checked here is
// what readers get.
export async function POST(request) {
  const body = await request.json().catch(() => ({}))
  const id = String(body?.id ?? '').trim()
  if (!id) return fail(400, 'Missing id')

  const acct = await getAuthedAccount().catch(() => null)
  if (!acct?.authorId) return fail(401, 'Log in to add audio.')

  const db = adminDb()
  const { data: row, error } = await db
    .from('article_audio')
    .select('id, post_id, status, paid, filename, bytes, duration_s, posts!inner(author_id)')
    .eq('id', id)
    .eq('posts.author_id', acct.authorId)
    .maybeSingle()
  if (error) return fail(500, 'Could not finish the upload. Try again.')
  if (!row) return fail(404, 'Upload not found.')
  if (row.status === 'ready') return NextResponse.json({ ok: true, audio: editorAudio(row) })

  const bucket = db.storage.from(ARTICLE_AUDIO_BUCKET)
  const { data: file, error: dlErr } = await bucket.download(audioPath(row))
  if (dlErr || !file) return fail(400, 'The upload didn’t arrive. Try again.')

  const mp3 = readMp3(Buffer.from(await file.arrayBuffer()))
  if (!mp3) {
    await deleteAudio(db, [row]).catch((err) => console.error('[article-audio]', err.message))
    return fail(415, 'That file isn’t an MP3 we can play. Export it as an MP3 and try again.')
  }

  const { error: upErr } = await bucket.upload(samplePath(row), mp3.cut(sampleSeconds(mp3.durationS)), {
    contentType: 'audio/mpeg',
    upsert: true,
  })
  if (upErr) {
    console.error('[article-audio] sample upload failed:', upErr.message)
    return fail(500, 'Could not save the recording. Try again.')
  }

  const ready = { status: 'ready', bytes: file.size, duration_s: Math.round(mp3.durationS) }
  const { error: saveErr } = await db.from('article_audio').update(ready).eq('id', row.id)
  if (saveErr) return fail(500, 'Could not save the recording. Try again.')

  // Earlier tries go; a paid recording stays until this one is paid for.
  await dropOtherAudio(db, row.post_id, row.id, { unpaidOnly: true })
  return NextResponse.json({ ok: true, audio: editorAudio({ ...row, ...ready }) })
}
