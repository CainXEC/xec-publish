// =============================================================================
//  guessLang.js — is this post in a language the reader may not know?
//
//  Only decides whether to OFFER translation beside a post (it is always in the
//  post's menu), so it's small and cautious: an unsure guess is null, and null
//  shows nothing. Codes match lib/translateLangs.js.
// =============================================================================

const SCRIPTS = [
  ['ja', /[\u3040-\u30ff]/g],
  ['ko', /[\uac00-\ud7af]/g],
  ['zh', /[\u4e00-\u9fff]/g],
  ['ar', /[\u0600-\u06ff]/g],
  ['hi', /[\u0900-\u097f]/g],
  ['ru', /[\u0400-\u04ff]/g],
]

// Short everyday words. Ones shared between these languages are left out.
const WORDS = {
  en: 'the and is are you of to for this that with have was not it my your be from will what we they',
  es: 'el los las una es y que por para con está pero muy más como mi ser hay también gracias',
  pt: 'o os uma é e não com para você mais muito meu também obrigado são isso foi ao tem',
  fr: 'le les des est et une pas pour avec vous je nous dans sur mais merci très cette ce',
  de: 'der die das und ist nicht ich ein eine mit für auf wir sie aber auch danke zu sind',
  it: 'il gli che è non una per con sono di ma anche grazie più questo della mi nel',
  id: 'yang dan ini itu dengan untuk tidak akan saya ada dari sudah ke di lagi bisa semua karena tak telah',
  tr: 'bir ve bu için çok ile ben ama değil gibi daha var ne teşekkürler olarak kadar',
}
const SETS = Object.entries(WORDS).map(([code, words]) => [code, new Set(words.split(' '))])

/** A supported language code, or null when it isn't clear. */
export function guessLang(text) {
  const clean = String(text ?? '')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[@#]\S+/g, ' ')
    .toLowerCase()
  const letters = (clean.match(/\p{L}/gu) ?? []).length
  if (letters < 6) return null

  for (const [code, re] of SCRIPTS) {
    // Japanese mixes in Chinese characters, so a little kana is enough.
    if ((clean.match(re) ?? []).length >= letters * (code === 'ja' ? 0.15 : 0.5)) return code
  }

  const words = clean.match(/\p{L}+/gu) ?? []
  const scores = SETS.map(([code, set]) => [code, words.filter((w) => set.has(w)).length]).sort((a, b) => b[1] - a[1])
  const [[best, hits], [, next]] = scores
  return hits >= 3 && hits >= next * 2 ? best : null
}

/** True when `text` is clearly in none of the browser's languages. */
export function isForeignTo(text, languages) {
  const code = guessLang(text)
  return Boolean(code) && !languages.some((l) => String(l).toLowerCase().split('-')[0] === code)
}
