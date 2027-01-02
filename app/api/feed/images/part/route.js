export const runtime = 'nodejs'

import { NextResponse } from 'next/server'
import { adminDb } from '@/lib/db'
import { getAuthedAccount } from '@/lib/authHelpers'
import { MAX_PARTS, PART_BYTES } from '@/lib/bigGif'
import { isUploadId, savePart } from '@/lib/uploadParts'

// =============================================================================
//  POST /api/feed/images/part?id=<uuid>&n=<0…> — one piece of a big GIF.
//
//  Body: the raw bytes of piece n. Logged-in accounts only. Nothing is looked at
//  here; POST /api/feed/images?id=<uuid>&parts=<count> joins the pieces and does
//  all the cleaning and checking (see lib/uploadParts).
//
//  No rate limiter: each one costs Redis commands, which are in short supply, and
//  savePart already caps how much an account can have waiting.
// =============================================================================

function fail(status, error) {
  return NextResponse.json({ ok: false, error }, { status })
}

export async function POST(request) {
  const acct = await getAuthedAccount().catch(() => null)
  if (!acct?.accountId) return fail(401, 'Log in to add pictures.')

  const params = new URL(request.url).searchParams
  const id = params.get('id')
  const n = Number(params.get('n') || NaN)
  if (!isUploadId(id) || !Number.isInteger(n) || n < 0 || n >= MAX_PARTS) {
    return fail(400, 'Could not read the picture.')
  }

  const declared = Number(request.headers.get('content-length') || 0)
  if (declared > PART_BYTES) return fail(413, 'That GIF is too big.')
  let bytes
  try {
    bytes = Buffer.from(await request.arrayBuffer())
  } catch {
    return fail(400, 'Could not read the picture.')
  }
  if (bytes.length === 0) return fail(400, 'No picture received.')
  if (bytes.length > PART_BYTES) return fail(413, 'That GIF is too big.')

  try {
    const result = await savePart(adminDb().storage, acct.accountId, id, n, bytes)
    if (result === 'busy') return fail(429, 'Too many GIFs at once. Let the others finish first.')
  } catch (err) {
    console.error('[upload-parts]', err instanceof Error ? err.message : err)
    return fail(500, 'Could not save the picture. Try again.')
  }
  return NextResponse.json({ ok: true })
}
