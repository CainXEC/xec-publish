// Small bars, for how many people viewed something. Same line style as UnlockIcon;
// sized by the text beside it and drawn in its color, so it stays quiet.
export default function ViewsIcon() {
  return (
    <svg
      width="1em"
      height="1em"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinejoin="round"
      aria-hidden
      // Inline, because the site's base styles make every svg a block.
      style={{ display: 'inline-block', verticalAlign: '-0.1em' }}
    >
      <path d="M3 13h6v8H3zM9 9h6v12H9zM15 4h6v17h-6z" />
    </svg>
  )
}
