'use client'
// Shown in place of cashtab.com while the web wallet is switched off — see
// lib/ecash/cashtabWeb.js. Catches plain <a> links here; code that opens a
// window calls warnCashtabWeb() itself.
import { useEffect, useState } from 'react'
import {
  CASHTAB_WEB_OFF,
  CASHTAB_WEB_BLOCKED_EVENT,
  bip21FromCashtabUrl,
  isCashtabWebUrl,
  warnCashtabWeb,
} from '@/lib/ecash/cashtabWeb'

const button = {
  font: 'inherit', cursor: 'pointer', padding: '10px 14px', borderRadius: 6,
  border: '1px solid #555', background: 'transparent', color: '#f4efe3',
}

export default function CashtabWebWarning() {
  const [url, setUrl] = useState(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!CASHTAB_WEB_OFF) return
    const onBlocked = (e) => { setCopied(false); setUrl(e.detail.url) }
    // Capture phase, so a modal that stops propagation can't let a link through.
    // Only the navigation is cancelled: the link's own handlers still run, so a
    // payment screen keeps watching for a payment made from the app.
    const onClick = (e) => {
      const a = e.target instanceof Element ? e.target.closest('a[href]') : null
      if (!a || !isCashtabWebUrl(a.href)) return
      e.preventDefault()
      warnCashtabWeb(a.href)
    }
    window.addEventListener(CASHTAB_WEB_BLOCKED_EVENT, onBlocked)
    document.addEventListener('click', onClick, true)
    document.addEventListener('auxclick', onClick, true)
    return () => {
      window.removeEventListener(CASHTAB_WEB_BLOCKED_EVENT, onBlocked)
      document.removeEventListener('click', onClick, true)
      document.removeEventListener('auxclick', onClick, true)
    }
  }, [])

  if (!url) return null
  const bip21 = bip21FromCashtabUrl(url)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(bip21)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="cashtab-off-title"
      onClick={(e) => { e.stopPropagation(); setUrl(null) }}
      style={{ position: 'fixed', inset: 0, zIndex: 2147483647, background: 'rgba(0,0,0,0.75)', display: 'grid', placeItems: 'center', padding: 16 }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: 440, maxHeight: '90dvh', overflowY: 'auto', background: '#151515', color: '#f4efe3', border: '1px solid #d9534f', borderRadius: 10, padding: 20, lineHeight: 1.5, fontSize: 14, textAlign: 'left' }}
      >
        <h2 id="cashtab-off-title" style={{ margin: '0 0 10px', fontSize: 17, color: '#ff7b72' }}>
          Do not open cashtab.com
        </h2>
        <p style={{ margin: '0 0 10px' }}>
          The Cashtab web wallet was hacked on December 27, 2026. We have turned off our links to it.
        </p>
        <p style={{ margin: '0 0 10px' }}>
          If you opened cashtab.com that day, move your funds to a new wallet made in the Cashtab app or browser extension.
        </p>
        <p style={{ margin: '0 0 16px' }}>
          {bip21
            ? 'To finish this payment: copy it, then paste it into the address field of the Cashtab mobile app. Keep this page open.'
            : 'Use the Cashtab mobile app or browser extension instead.'}
        </p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {bip21 ? (
            <button type="button" style={{ ...button, background: '#f4efe3', color: '#151515', borderColor: '#f4efe3' }} onClick={copy}>
              {copied ? 'Copied' : 'Copy payment'}
            </button>
          ) : null}
          <button type="button" style={button} onClick={() => setUrl(null)}>Close</button>
        </div>
      </div>
    </div>
  )
}
