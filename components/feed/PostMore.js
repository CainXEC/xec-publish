'use client'
// =============================================================================
//  PostMore.js — the "⋯" menu at the top right of a feed post: everything you do
//  to a post now and then, so the row under it can stay short. Translate, copy
//  link, the transaction itself, and (your own posts) pin and delete.
//
//  Following and blocking are about the person, and stay by the name (PostMenu).
// =============================================================================

import { useEffect, useRef, useState } from 'react'

export default function PostMore({ txid, deleted = false, onTranslate = null, own = null }) {
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState('') // '' | 'Copied ✓' | "Couldn't copy"
  const rootRef = useRef(null)
  const timer = useRef(null)

  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => {
    if (!open) return undefined
    const onDown = (e) => {
      if (!rootRef.current?.contains(e.target)) setOpen(false)
    }
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/feed/${txid}`)
      setCopied('Copied ✓')
    } catch {
      setCopied("Couldn't copy")
    }
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      setCopied('')
      setOpen(false)
    }, 900)
  }
  const then = (fn) => () => {
    setOpen(false)
    fn()
  }

  return (
    <span className="postmenu postmore" ref={rootRef}>
      <button
        type="button"
        className="menubtn"
        onClick={() => setOpen((s) => !s)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="More"
        title="More"
      >
        ⋯
      </button>
      {open ? (
        <div className="menupop" role="menu">
          {onTranslate ? (
            <button type="button" role="menuitem" className="menuitem" onClick={then(onTranslate)}>
              Translate
            </button>
          ) : null}
          {!deleted ? (
            <button type="button" role="menuitem" className="menuitem" onClick={() => void copy()}>
              <span aria-live="polite">{copied || 'Copy link'}</span>
            </button>
          ) : null}
          <a
            role="menuitem"
            className="menuitem"
            href={`https://explorer.e.cash/tx/${txid}`}
            target="_blank"
            rel="noreferrer"
            onClick={() => setOpen(false)}
          >
            See it on-chain ↗
          </a>
          {own ? (
            <>
              <button type="button" role="menuitem" className="menuitem" onClick={then(own.onPin)} disabled={own.pinBusy}>
                {own.pinned ? 'Unpin from profile' : 'Pin to profile'}
              </button>
              <button type="button" role="menuitem" className="menuitem danger" onClick={then(own.onDelete)} disabled={own.deleting}>
                {own.deleting ? 'Deleting…' : 'Delete'}
              </button>
            </>
          ) : null}
        </div>
      ) : null}
    </span>
  )
}
