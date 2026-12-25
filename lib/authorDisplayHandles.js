import { adminDb } from '@/lib/db'
import { scheduleHandleReverifyIfStale } from '@/lib/resolveProfile'
import { avatarRef } from '@/lib/avatarRef'

// Live byline renders (a feed page, a comment thread) resolve many accounts at
// once. Each STALE handle-holder scheduled here fires one out-of-band Chronik
// holder check (see scheduleHandleReverifyIfStale) so a viewer — not just the
// owner — reverts a sold handle. Cap how many we schedule per call so a cold
// cache can't fan out a burst of Chronik lookups from one render; the rest are
// caught on the next render (the ones we do check bump their timestamp and go
// fresh, so the frontier advances each time).
const REVERIFY_SCHEDULE_CAP = 8

// The columns every account row needs to (a) render its byline and (b) schedule
// the on-chain re-verification that clears a handle the account no longer holds.
const HANDLE_ROW_COLUMNS =
  'display_handle, handle_color, avatar_hash, avatar_shape, active_handle_token_id, display_handle_checked_at, ' +
  'account_addresses(address, is_primary), authors(is_ai)'

// Primary wallet out of an embedded account_addresses list, or null.
function primaryAddressOf(row) {
  const rows = Array.isArray(row?.account_addresses) ? row.account_addresses : []
  return rows.find((a) => a?.is_primary === true)?.address ?? null
}

/**
 * Map author_id -> the handle that author currently displays as their identity.
 *
 * The chosen handle lives on `accounts.display_handle` (set by the login
 * auto-bind and the display-handle picker), keyed to the account's `author_id`.
 * Authors who haven't bound a handle are simply absent from the map, so callers
 * fall back to `authors.username`.
 *
 * This is the same source `/api/me` and `getAuthedAccount` read, so a post
 * byline agrees with the nav identity for the same person.
 *
 * Returns `{ handle, color, avatar, isAi }` per author: `color` is the account's
 * chosen handle color (one of the approved theme swatches) or null for the theme
 * default; `avatar` is its profile picture (lib/avatarRef) or null (only handle holders are
 * in this map, which is what keeps pictures to live handles); `isAi` is the author's AI-operated flag (authors.is_ai), riding
 * along so bylines can carry the [AI] label without a second lookup.
 *
 * @param {Array<string|null|undefined>} authorIds
 * @param {import('@supabase/supabase-js').SupabaseClient} [client] reuse a caller's client
 * @returns {Promise<Record<string, { handle: string, color: string|null, avatar: string|null, isAi: boolean }>>}
 */
export async function displayHandlesByAuthorId(authorIds, client) {
  const ids = Array.from(new Set((authorIds ?? []).filter(Boolean)))
  if (ids.length === 0) return {}

  const supabase = client ?? adminDb()
  const { data } = await supabase
    .from('accounts')
    .select(`id, author_id, ${HANDLE_ROW_COLUMNS}`)
    .in('author_id', ids)
    .not('display_handle', 'is', null)

  const map = {}
  let scheduled = 0
  for (const row of data ?? []) {
    // First non-null wins if an author somehow has multiple accounts.
    if (row?.author_id && row.display_handle && !map[row.author_id]) {
      const author = Array.isArray(row.authors) ? row.authors[0] : row.authors
      map[row.author_id] = {
        handle: row.display_handle,
        color: row.handle_color ?? null,
        avatar: avatarRef(row),
        isAi: author?.is_ai === true,
      }
      // Reconcile a sold handle even when only a viewer (not the owner) sees it.
      // Counts only checks that actually fired (stale rows) against the cap.
      if (scheduled < REVERIFY_SCHEDULE_CAP && scheduleHandleReverifyIfStale(row, primaryAddressOf(row))) {
        scheduled += 1
      }
    }
  }
  return map
}

/**
 * Map account id -> the handle that account currently displays.
 *
 * Same source as {@link displayHandlesByAuthorId} (`accounts.display_handle`),
 * but keyed by the account's own id — which is what feed posts carry
 * (feed_posts.author_account_id). Used to render post bylines with the poster's
 * CURRENT handle rather than the one frozen at write time: if the account has
 * since sold/unbound its handle, it's absent here and the byline falls back to
 * the address, so old posts stop showing a handle the account no longer holds.
 *
 * Returns `{ handle, color, avatar, isAi }` per account — same fields as
 * {@link displayHandlesByAuthorId}.
 *
 * @param {Array<string|null|undefined>} accountIds
 * @param {import('@supabase/supabase-js').SupabaseClient} [client] reuse a caller's client
 * @returns {Promise<Record<string, { handle: string, color: string|null, avatar: string|null, isAi: boolean }>>}
 */
export async function displayHandlesByAccountId(accountIds, client) {
  const ids = Array.from(new Set((accountIds ?? []).filter(Boolean)))
  if (ids.length === 0) return {}

  const supabase = client ?? adminDb()
  const { data } = await supabase
    .from('accounts')
    .select(`id, ${HANDLE_ROW_COLUMNS}`)
    .in('id', ids)
    .not('display_handle', 'is', null)

  const map = {}
  let scheduled = 0
  for (const row of data ?? []) {
    if (row?.id && row.display_handle && !map[row.id]) {
      const author = Array.isArray(row.authors) ? row.authors[0] : row.authors
      map[row.id] = {
        handle: row.display_handle,
        color: row.handle_color ?? null,
        avatar: avatarRef(row),
        isAi: author?.is_ai === true,
      }
      // Reconcile a sold handle even when only a viewer (not the owner) sees it.
      if (scheduled < REVERIFY_SCHEDULE_CAP && scheduleHandleReverifyIfStale(row, primaryAddressOf(row))) {
        scheduled += 1
      }
    }
  }
  return map
}
