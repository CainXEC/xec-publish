// The small outline icons beside counts and actions. One line style, drawn in the
// color of the text next to them and sized by it, so a row of them stays quiet.
// Emoji are for what readers pick themselves (reactions), not for the site's own marks.
const PATHS = {
  unlock: 'M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2zM7 11V7a5 5 0 0 1 9.9-1',
  comment: 'M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8z',
  repost: 'M17 1l4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 23l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3',
  views: 'M3 13h6v8H3zM9 9h6v12H9zM15 4h6v17h-6z',
}

export default function LineIcon({ name }) {
  return (
    <svg
      className="lineicon"
      width="1.1em"
      height="1.1em"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      // Inline, because the site's base styles make every svg a block.
      style={{ display: 'inline-block', verticalAlign: '-0.15em' }}
    >
      <path d={PATHS[name]} />
    </svg>
  )
}
