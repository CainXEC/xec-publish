/**
 * Replace stray halves of emoji-style characters (lone surrogates) with "�",
 * which is what saving text as UTF-8 does to them anyway.
 *
 * Use it on any HTML handed to jsdom or DOMPurify on the server: two stray low
 * halves in a row make jsdom's parser (parse5 7.x) throw (GHSA-wp8c-jm64-5g84),
 * and the fixed parser can't be loaded on Vercel (see the jsdom note in CLAUDE.md).
 * With the `u` flag, \p{Surrogate} matches only halves that have no partner.
 */
export function wellFormed(text) {
  return text.replace(/\p{Surrogate}/gu, '\uFFFD')
}
