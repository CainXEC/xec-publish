export const runtime = 'nodejs'
// Cleaning + the safety check can take a few seconds on a big picture.
export const maxDuration = 60

import { createHash } from 'node:crypto'
import { NextResponse } from 'next/server'
import { adminDb } from '@/lib/db'
import { getAuthedAccount } from '@/lib/authHelpers'
import { rateLimit } from '@/lib/rateLimit'
import { BIG_GIF_BYTES, MAX_PARTS } from '@/lib/bigGif'
import { FEED_IMAGE_BUCKET, PROFILE_PICTURE_SIDE } from '@/lib/feedImages'
import { animationSheets } from '@/lib/animationSheets'
import { moderateAnimation, moderateImage, ModerationUnavailableError } from '@/lib/moderateImage'
import { isUploadId, joinParts } from '@/lib/uploadParts'

// =============================================================================
//  POST /api/feed/images — upload ONE picture for a feed post.
//
//  Body: the raw picture bytes (the composer already shrank it to ≤2048px JPEG
//  in the browser, so it's well under Vercel's 4.5 MB request limit). A GIF over
//  4 MB can't be shrunk there, so it's sent in pieces first (./part, up to 15 MB)
//  and this is called with ?id=<uuid>&parts=<count> and no body.
//
//  1. Logged-in accounts only, rate-limited per account (uploads happen BEFORE
//     the post is paid for, so they need their own brake).
//  2. Cleaned: decoded and re-encoded to WebP by sharp — turned upright, capped
//     at 2048px, and every bit of metadata (GPS location, camera, comments)
//     dropped. Anything sharp can't decode as an ordinary picture is refused.
//     A GIF (or animated WebP) keeps all its frames and becomes an animated WebP,
//     usually around a third of the GIF's size; a long or large one is also shown
//     smaller, so it stays quick to load.
//  3. Safety-checked (lib/moderateImage) on a small copy — for an animation, on
//     every one of its frames (lib/animationSheets). A refused picture is
//     recorded in feed_images as 'blocked' and its file is NEVER stored.
//  4. Stored in the public `feed-images` bucket as <sha256>.webp and recorded.
//
//  ?for=profile uploads a PROFILE PICTURE instead: handle owners only, and step 2
//  crops it to a 400×400 square (always still). Same check, same bucket; it's shown only once
//  it's paid for (app/api/profile/picture).
//
//  Returns { ok, hash, width, height }. The composer puts [image:<hash>] in the
//  post text (lib/feedImages), so the on-chain hash commits to these bytes.
// =============================================================================

const MAX_UPLOAD_BYTES = 4 * 1024 * 1024
const MAX_STORED_BYTES = 4 * 1024 * 1024 // the bucket's own limit (sql/feed_images.sql)
const MAX_SIDE = 2048
const MAX_PIXELS = 50_000_000
// The same for an animation, all its frames added up: what we'll read, and what we
// keep (a 100-frame GIF is stored about 940px wide, sharp enough for the feed).
const MAX_ANIMATION_PIXELS = 400_000_000
const STORED_ANIMATION_PIXELS = 50_000_000
// Every frame is safety-checked at a fixed cost, so more frames = a smaller look at
// each (lib/animationSheets). Past this they'd be too small to judge.
const MAX_FRAMES = 300
const CHECK_SIDE = 1024
const ALLOWED_FORMATS = new Set(['jpeg', 'png', 'webp', 'gif'])
// The only file readers the image engine may use. Everything else is switched off
// before an upload is opened, because the check above only runs once a file has
// been read, and the readers for SVG and AVIF/HEIC have had holes that let a
// crafted file run code. The browser sends those as JPEG anyway (prepareUpload).
const ALLOWED_READERS = ['Jpeg', 'Png', 'Webp', 'Nsgif'].map((name) => `VipsForeignLoad${name}`)
const UPLOADS_PER_HOUR = 30

const REFUSED_MESSAGE =
  'This picture can’t be posted. Pictures with nudity, gore or hateful imagery aren’t allowed.'

const ANIMATION_TOO_BIG = 'That GIF is too long or too large. Try a shorter or smaller one.'

function fail(status, error) {
  return NextResponse.json({ ok: false, error }, { status })
}

// sharp is loaded on first use, not at import time: if its image engine ever
// fails to load on the server, only picture uploads fail (with a clear message)
// instead of the whole route erroring. A failed load is retried next request.
let sharpLoading
function loadSharp() {
  sharpLoading ??= import('sharp').then(
    ({ default: sharp }) => {
      sharp.block({ operation: ['VipsForeignLoad'] })
      sharp.unblock({ operation: ALLOWED_READERS })
      return sharp
    },
    (err) => {
      sharpLoading = undefined
      throw err
    },
  )
  return sharpLoading
}

const ENGINE_DOWN = 'Pictures can’t be processed right now. Try again later.'

// GET = health check: is picture processing available on this server?
export async function GET() {
  try {
    await loadSharp()
    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[feed-images] sharp failed to load', err)
    return fail(503, ENGINE_DOWN)
  }
}

/** An animation as a WebP that fits our limits, or null if it can't be made to. */
async function animatedWebp(sharp, input, { width, height, frames }) {
  let scale = Math.min(
    1,
    MAX_SIDE / Math.max(width, height),
    Math.sqrt(STORED_ANIMATION_PIXELS / (width * height * frames)),
  )
  for (let attempt = 0; attempt < 3; attempt++) {
    // Timing and looping carry over by themselves. Effort 2 is about twice as fast
    // as the default and 1% bigger.
    const bytes = await sharp(input, {
      animated: true,
      limitInputPixels: MAX_ANIMATION_PIXELS,
      failOn: 'error',
    })
      .resize({ width: Math.max(1, Math.round(width * scale)) })
      .webp({ quality: 82, effort: 2 })
      .toBuffer()
    if (bytes.length <= MAX_STORED_BYTES) return bytes
    scale *= 0.9 * Math.sqrt(MAX_STORED_BYTES / bytes.length)
  }
  return null
}

/** The uploaded bytes: the request's body, or a big GIF's pieces put together. */
async function readUpload(request, accountId) {
  const params = new URL(request.url).searchParams
  if (params.has('parts')) {
    const id = params.get('id')
    const count = Number(params.get('parts') || NaN)
    if (!isUploadId(id) || !Number.isInteger(count) || count < 1 || count > MAX_PARTS) return Buffer.alloc(0)
    return joinParts(adminDb().storage, accountId, id, count)
  }
  return Buffer.from(await request.arrayBuffer())
}

export async function POST(request) {
  const acct = await getAuthedAccount().catch(() => null)
  if (!acct?.accountId) return fail(401, 'Log in to add pictures.')
  const forProfile = new URL(request.url).searchParams.get('for') === 'profile'
  if (forProfile && !acct.handle) {
    return fail(403, 'Profile pictures are for handle owners.')
  }

  if (!(await rateLimit(`acct:${acct.accountId}`, UPLOADS_PER_HOUR, 3600, 'feed-image-upload'))) {
    return fail(429, 'Too many pictures for now. Try again in a while.')
  }

  const declared = Number(request.headers.get('content-length') || 0)
  if (declared > MAX_UPLOAD_BYTES) return fail(413, 'That picture is too big (4 MB max).')
  let input
  try {
    input = await readUpload(request, acct.accountId)
  } catch (err) {
    console.error('[feed-images] could not read the upload:', err instanceof Error ? err.message : err)
    return fail(400, 'Could not read the picture.')
  }
  if (input.length === 0) return fail(400, 'No picture received.')
  const inParts = new URL(request.url).searchParams.has('parts')
  if (input.length > (inParts ? BIG_GIF_BYTES : MAX_UPLOAD_BYTES)) {
    return fail(413, inParts ? ANIMATION_TOO_BIG : 'That picture is too big (4 MB max).')
  }

  let sharp
  try {
    sharp = await loadSharp()
  } catch (err) {
    console.error('[feed-images] sharp failed to load', err)
    return fail(503, ENGINE_DOWN)
  }

  // ---- 2. clean ------------------------------------------------------------
  let bytes
  let width
  let height
  let frames
  try {
    const opts = { limitInputPixels: MAX_PIXELS, failOn: 'error' }
    const meta = await sharp(input, opts).metadata()
    if (!ALLOWED_FORMATS.has(meta.format)) {
      return fail(415, 'Use a JPG, PNG, WebP or GIF picture.')
    }
    frames = meta.pages ?? 1
    if (frames > 1 && !forProfile) {
      if (frames > MAX_FRAMES || meta.width * meta.height * frames > MAX_ANIMATION_PIXELS) {
        return fail(413, ANIMATION_TOO_BIG)
      }
      bytes = await animatedWebp(sharp, input, { width: meta.width, height: meta.height, frames })
      if (!bytes) return fail(413, ANIMATION_TOO_BIG)
      // Ask the finished file: a run of identical frames is merged as it's written.
      const stored = await sharp(bytes, opts).metadata()
      width = stored.width
      height = stored.height
      frames = stored.pages ?? 1
    } else {
      if (input.length > MAX_UPLOAD_BYTES) return fail(413, 'That picture is too big (4 MB max).')
      const cleaned = await sharp(input, opts)
        .rotate() // apply the phone's orientation flag before the flag is dropped
        .resize(
          forProfile
            ? { width: PROFILE_PICTURE_SIDE, height: PROFILE_PICTURE_SIDE, fit: 'cover' }
            : { width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true },
        )
        .webp({ quality: 82 })
        .toBuffer({ resolveWithObject: true })
      bytes = cleaned.data
      width = cleaned.info.width
      height = cleaned.info.height
      frames = 1
    }
  } catch {
    return fail(415, 'That file isn’t a picture we can use.')
  }
  const hash = createHash('sha256').update(bytes).digest('hex')

  const db = adminDb()
  const { data: existing, error: readErr } = await db
    .from('feed_images')
    .select('status')
    .eq('hash', hash)
    .maybeSingle()
  if (readErr) {
    console.error('[feed-images] lookup failed:', readErr.message)
    return fail(500, 'Could not save the picture. Try again.')
  }
  // The same picture again: already checked + stored (or already refused).
  if (existing?.status === 'ok') return NextResponse.json({ ok: true, hash, width, height })
  if (existing) return fail(422, REFUSED_MESSAGE)

  // ---- 3. safety check -----------------------------------------------------
  let verdict
  try {
    if (frames > 1) {
      verdict = await moderateAnimation(await animationSheets(sharp, bytes, { width, height, frames }))
    } else {
      const small = await sharp(bytes)
        .resize({ width: CHECK_SIDE, height: CHECK_SIDE, fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#ffffff' })
        .jpeg({ quality: 80 })
        .toBuffer()
      verdict = await moderateImage(small)
    }
  } catch (err) {
    const why = err instanceof ModerationUnavailableError ? err.message : String(err)
    console.error('[feed-images] safety check unavailable:', why)
    return fail(503, 'We couldn’t check this picture right now. Try again in a moment.')
  }

  if (!verdict.allowed) {
    if (verdict.category === 'child_safety') {
      console.error(`[feed-images] CHILD-SAFETY refusal: account ${acct.accountId}, picture ${hash}`)
    }
    const { error } = await db.from('feed_images').upsert(
      {
        hash,
        account_id: acct.accountId,
        status: 'blocked',
        category: verdict.category,
        reason: verdict.reason,
        width,
        height,
        bytes: bytes.length,
      },
      { onConflict: 'hash' },
    )
    if (error) console.error('[feed-images] could not record refusal:', error.message)
    return fail(422, REFUSED_MESSAGE)
  }

  // ---- 4. store ------------------------------------------------------------
  const { error: upErr } = await db.storage
    .from(FEED_IMAGE_BUCKET)
    .upload(`${hash}.webp`, bytes, { contentType: 'image/webp', cacheControl: '3600', upsert: true })
  if (upErr) {
    console.error('[feed-images] storage upload failed:', upErr.message)
    return fail(500, 'Could not save the picture. Try again.')
  }
  const { error: insErr } = await db.from('feed_images').upsert(
    {
      hash,
      account_id: acct.accountId,
      status: 'ok',
      width,
      height,
      bytes: bytes.length,
    },
    { onConflict: 'hash' },
  )
  if (insErr) console.error('[feed-images] could not record upload:', insErr.message)

  return NextResponse.json({ ok: true, hash, width, height })
}
