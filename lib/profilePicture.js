import { PROFILE_PICTURE_SIDE } from '@/lib/feedImages'

/**
 * Can this uploaded picture be someone's profile picture? It must have passed the
 * safety check and still be up, and be the 400×400 square the upload route makes
 * for profiles — so a hand-made request can't put a full-size post picture beside
 * every byline.
 *
 * @param {import('@supabase/supabase-js').SupabaseClient} supabase
 * @param {string} hash  a valid picture hash (isImageHash)
 * @returns {Promise<{ ok: true } | { ok: false, status: number, error: string }>}
 */
export async function readProfilePicture(supabase, hash) {
  const { data, error } = await supabase
    .from('feed_images')
    .select('status, width, height')
    .eq('hash', hash)
    .maybeSingle()
  if (error) return { ok: false, status: 500, error: 'Could not check that picture. Try again.' }
  if (
    data?.status !== 'ok' ||
    data.width !== PROFILE_PICTURE_SIDE ||
    data.height !== PROFILE_PICTURE_SIDE
  ) {
    return { ok: false, status: 400, error: 'That picture can’t be used. Choose it again.' }
  }
  return { ok: true }
}
