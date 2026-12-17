/**
 * Tidy the whitespace a removed media link leaves behind (lib/xLinks,
 * lib/youtubeLinks, lib/egiftLinks): no trailing spaces, at most one blank line
 * in a row, nothing at either end.
 *
 * Line by line rather than /[^\S\n]+\n/, which takes quadratic time on a long
 * run of spaces — and a post can be 10,000 of them.
 */
export function tidyStripped(text) {
  return text
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
