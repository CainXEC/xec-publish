export const runtime = 'nodejs'

import { NextResponse } from 'next/server'
import { adminDb } from '@/lib/db'
import { getAuthedAccount } from '@/lib/authHelpers'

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
