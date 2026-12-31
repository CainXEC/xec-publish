// Limits, price and wording for article recordings — shared by the browser and
// the server. The server-only half (storage, database) is lib/articleAudio.js.

// Every listen costs us bandwidth in proportion to the file's size, so that's
// what the one-time fee follows: 500 XEC per MB, 1,000 XEC at least.
export const ARTICLE_AUDIO_XEC_PER_MB = 500
export const ARTICLE_AUDIO_MIN_FEE_XEC = 1000

/** Price of adding a recording of this size, in whole XEC. Part MBs round up. */
export function articleAudioFeeXec(bytes) {
  const mb = Math.ceil(Math.max(0, Number(bytes) || 0) / 1_000_000)
  return Math.max(ARTICLE_AUDIO_MIN_FEE_XEC, mb * ARTICLE_AUDIO_XEC_PER_MB)
}

/** Biggest upload. About 50 minutes at 128 kbps. Matches the bucket's own limit. */
export const ARTICLE_AUDIO_MAX_BYTES = 50 * 1024 * 1024

/** What a reader who hasn't unlocked the article can hear. */
export const ARTICLE_AUDIO_SAMPLE_S = 30

/** Sample length for a recording: 30 seconds, but never more than half of it. */
export function sampleSeconds(durationS) {
  return Math.min(ARTICLE_AUDIO_SAMPLE_S, Math.max(0, Number(durationS) || 0) / 2)
}

/** 75 -> "1:15", 3725 -> "1:02:05". */
export function formatDuration(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}
