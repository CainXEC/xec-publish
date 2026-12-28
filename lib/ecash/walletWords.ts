/**
 * Tidy a wallet's words as pasted into a settings page. A stray space, line break
 * or capital letter would otherwise open a completely different, empty wallet.
 */
export function tidyWalletWords(words: string): string {
  return words.trim().toLowerCase().split(/\s+/).join(" ");
}
