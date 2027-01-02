'use client'
// =============================================================================
//  TextMenu.js — a menu that looks like a word with a ▾ after it.
//
//  The real <select> lies invisibly over the word, so it opens, tabs and reads out
//  like any other menu, while the word can be shorter than the option it stands for
//  (a <select> on its own is as wide as its longest option).
// =============================================================================

export default function TextMenu({ name, label, value, onChange, className = '', children }) {
  return (
    <span className={`np-menu ${className}`}>
      <span aria-hidden="true">{label}</span>
      <svg width="7" height="7" viewBox="0 0 8 8" fill="currentColor" aria-hidden="true">
        <path d="M0 2h8L4 6.5z" />
      </svg>
      <select aria-label={name} value={value} onChange={(e) => onChange(e.target.value)}>
        {children}
      </select>
    </span>
  )
}
