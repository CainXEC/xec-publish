export const runtime = 'nodejs'

import { NextResponse } from 'next/server'
import { rateLimit, getClientIp } from '@/lib/rateLimit'
import { adminDb } from '@/lib/db'
import { getAuthedAccount } from '@/lib/authHelpers'
import { isAvatarShape } from '@/lib/avatarRef'

/**
 * Choose how your own profile picture is shown: { shape: 'circle' | 'square' }.
 * Free (the picture itself doesn't change) and kept when the picture is replaced, so
 * it can be picked before the first one is paid for. Handle owners only, like the
 * picture.
 */
export async function PATCH(request) {
  const ip = getClientIp(request)
  if (!(await rateLimit(ip, 30, 60, 'profile-picture-shape'))) {
    return NextResponse.json({ error: 'Too many requests. Please slow down.' }, { status: 429 })
  }

  const acct = await getAuthedAccount()
  if (!acct) return NextResponse.json({ error: 'You must be signed in.' }, { status: 401 })
  if (!acct.handle) {
    return NextResponse.json({ error: 'Profile pictures are for handle owners.' }, { status: 403 })
  }

  const body = await request.json().catch(() => null)
  const shape = body?.shape
  if (!isAvatarShape(shape)) return NextResponse.json({ error: 'Pick circle or square.' }, { status: 400 })

  const { error } = await adminDb()
    .from('accounts')
    .update({ avatar_shape: shape })
    .eq('id', acct.accountId)
  if (error) {
    return NextResponse.json({ error: 'Could not change the shape. Try again.' }, { status: 500 })
  }
  return NextResponse.json({ ok: true, shape })
}

/** Remove your own profile picture. Free; setting one again is a new payment. */
export async function DELETE() {
  const acct = await getAuthedAccount()
  if (!acct) return NextResponse.json({ error: 'You must be signed in.' }, { status: 401 })

  const { error } = await adminDb()
    .from('accounts')
    .update({ avatar_hash: null })
    .eq('id', acct.accountId)
  if (error) {
    return NextResponse.json({ error: 'Could not remove the picture. Try again.' }, { status: 500 })
  }
  return NextResponse.json({ ok: true })
}
