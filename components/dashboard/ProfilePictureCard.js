'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import Avatar from '@/components/Avatar'
import EcashIcon from '@/components/EcashIcon'
import { useConfirmDialog } from '@/components/ConfirmDialog'
import { uploadPicture } from '@/components/feed/useComposerImages'
import { PROFILE_PICTURE_XEC } from '@/lib/feedPricing'
import { PROFILE_PICTURE_SIDE } from '@/lib/feedImages'
import { AVATAR_RADIUS, AVATAR_SHAPES, avatarRef } from '@/lib/avatarRef'
import { MAX_ZOOM, clampView, cropRect, initialView, panView } from '@/lib/cropSquare'
import { prewarmPaymentWatch } from '@/lib/ecash/watchPaymentAddress'
import { pollUntil } from '@/lib/ecash/pollUntil'
import { beginPayment, completePayment, abortPayment } from '@/lib/pocket/payGateway'
import {
  savePendingPicture,
  loadPendingPicture,
  clearPendingPicture,
} from '@/lib/pendingProfilePicture'

const PRICE = PROFILE_PICTURE_XEC.toLocaleString('en-US')
const FRAME = 240 // the crop frame, in screen pixels
const PREVIEW = 88 // the picture shown in this card, in screen pixels
// Past this, a pending payment that still can't be found was never made.
const ABANDON_AFTER_S = 15 * 60

/** Ask the server whether the payment for `hash` has landed (and set the picture). */
async function askConfirm({ hash, since, txid }) {
  const res = await fetch('/api/profile/picture/confirm', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ hash, since, ...(txid ? { txid } : {}) }),
  })
  const data = await res.json().catch(() => ({}))
  return { httpStatus: res.status, ok: res.ok, data }
}

/**
 * Profile settings → Profile picture. Handle owners only (the server gates too).
 * Pick a photo → drag/zoom it inside the frame → it's uploaded and safety-checked
 * (free) → pay 1,000 XEC → it shows beside the name everywhere. Removing is free, and
 * so is the shape (circle or square): an account setting, saved the moment it's picked.
 */
export default function ProfilePictureCard({
  initialHash = null,
  initialShape = 'circle',
  handle = null,
  color = '',
}) {
  const router = useRouter()
  const [current, setCurrent] = useState(initialHash)
  const [shape, setShape] = useState(initialShape)
  // idle → crop → ready (uploaded + checked) → paying → idle
  const [phase, setPhase] = useState('idle')
  const [photo, setPhoto] = useState(null) // { url, el, w, h }
  const [view, setView] = useState(null) // { cx, cy, zoom } — lib/cropSquare
  const [uploading, setUploading] = useState(false)
  const [readyHash, setReadyHash] = useState(null)
  const [intent, setIntent] = useState(null)
  const [payViaPocket, setPayViaPocket] = useState(false)
  const [starting, setStarting] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [notice, setNotice] = useState('')
  const [txidInput, setTxidInput] = useState('')
  const [confirmDialog, confirmDialogNode] = useConfirmDialog()
  const fileRef = useRef(null)
  const dragRef = useRef(null)
  // Blocks a double tap from starting two payments before `starting` re-renders.
  const payLockRef = useRef(false)
  const shapeSavingRef = useRef(false)

  // Free the photo's object URL when it's replaced or the card goes away.
  useEffect(() => {
    if (!photo) return undefined
    return () => URL.revokeObjectURL(photo.url)
  }, [photo])

  const finish = useCallback(
    (hash) => {
      clearPendingPicture(hash)
      payLockRef.current = false
      setCurrent(hash)
      setPhase('idle')
      setPhoto(null)
      setReadyHash(null)
      setIntent(null)
      setTxidInput('')
      setNotice('')
      window.dispatchEvent(new CustomEvent('sessionChanged'))
      router.refresh()
    },
    [router],
  )

  const reset = useCallback(() => {
    payLockRef.current = false
    setPhase('idle')
    setPhoto(null)
    setReadyHash(null)
    setIntent(null)
    setPayViaPocket(false)
    setTxidInput('')
    setNotice('')
  }, [])

  // A payment made on an earlier visit that never got confirmed: finish it quietly.
  useEffect(() => {
    const pending = loadPendingPicture()
    if (!pending) return undefined
    return pollUntil(
      async () => {
        const { httpStatus, ok, data } = await askConfirm({
          hash: pending.hash,
          since: pending.preparedAt,
          txid: pending.txid,
        })
        if (httpStatus === 429) return { backoff: true }
        if (data.status === 'set') {
          clearPendingPicture(pending.hash)
          setCurrent(pending.hash)
          window.dispatchEvent(new CustomEvent('sessionChanged'))
          return { done: true }
        }
        const tooOld = Date.now() / 1000 - (Number(pending.preparedAt) || 0) > ABANDON_AFTER_S
        if ((!ok && httpStatus < 500) || (ok && tooOld)) {
          clearPendingPicture(pending.hash)
          return { done: true }
        }
        return undefined
      },
      { intervalMs: 3000, maxLifetimeMs: 60_000 },
    )
  }, [])

  const pickFile = useCallback((file) => {
    if (!file) return
    setNotice('')
    const url = URL.createObjectURL(file)
    const el = new Image()
    el.onload = () => {
      const size = { w: el.naturalWidth, h: el.naturalHeight }
      if (!size.w || !size.h) {
        URL.revokeObjectURL(url)
        setNotice('Use a JPG, PNG, WebP or GIF picture.')
        return
      }
      setPhoto({ url, el, ...size })
      setView(initialView(size))
      setReadyHash(null)
      setPhase('crop')
    }
    el.onerror = () => {
      URL.revokeObjectURL(url)
      setNotice('Use a JPG, PNG, WebP or GIF picture.')
    }
    el.src = url
  }, [])

  // --- crop: drag to move, slider (or arrow keys) to adjust -------------------
  const onPointerDown = (e) => {
    if (uploading) return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    dragRef.current = { id: e.pointerId, x: e.clientX, y: e.clientY }
  }
  const onPointerMove = (e) => {
    const d = dragRef.current
    if (!d || d.id !== e.pointerId) return
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    dragRef.current = { ...d, x: e.clientX, y: e.clientY }
    setView((v) => panView(photo, v, dx, dy, FRAME))
  }
  const onPointerEnd = () => {
    dragRef.current = null
  }
  const onFrameKey = (e) => {
    const step = { ArrowLeft: [10, 0], ArrowRight: [-10, 0], ArrowUp: [0, 10], ArrowDown: [0, -10] }[e.key]
    if (!step || uploading) return
    e.preventDefault()
    setView((v) => panView(photo, v, step[0], step[1], FRAME))
  }

  const submitCrop = useCallback(async () => {
    if (!photo || !view || uploading) return
    setUploading(true)
    setNotice('')
    try {
      const { x, y, side } = cropRect(photo, view)
      const canvas = document.createElement('canvas')
      canvas.width = PROFILE_PICTURE_SIDE
      canvas.height = PROFILE_PICTURE_SIDE
      const ctx = canvas.getContext('2d')
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(photo.el, x, y, side, side, 0, 0, PROFILE_PICTURE_SIDE, PROFILE_PICTURE_SIDE)
      // PNG keeps a logo's see-through background; at this size it's well under the
      // upload limit even for a photo.
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
      if (!blob) throw new Error('Could not read that picture. Try another.')
      const hash = await uploadPicture(blob, { forProfile: true })
      setReadyHash(hash)
      setPhase('ready')
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not add that picture. Try again.')
    } finally {
      setUploading(false)
    }
  }, [photo, view, uploading])

  // --- pay --------------------------------------------------------------------
  const startPayment = useCallback(async () => {
    if (!readyHash || payLockRef.current) return
    payLockRef.current = true
    const hash = readyHash
    setStarting(true)
    setNotice('')
    prewarmPaymentWatch()
    // Pocket vs Cashtab is decided AT the tap (Cashtab needs the gesture).
    const pay = beginPayment({ kind: 'profile-picture', amountXec: PROFILE_PICTURE_XEC })
    setPayViaPocket(pay.mode === 'pocket')
    try {
      const res = await fetch('/api/profile/picture/prepare', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ hash }),
      })
      const data = await res.json()
      if (!res.ok || !data.ok) {
        abortPayment(pay)
        payLockRef.current = false
        setNotice(data.error || 'Could not start the payment. Try again.')
        return
      }
      const pending = { hash, preparedAt: data.preparedAt }
      savePendingPicture(pending)
      void completePayment(pay, { bip21: data.bip21Url, cashtabUrl: data.cashtabUrl }).then((r) => {
        if (r.ok && r.txid) {
          savePendingPicture({ ...pending, txid: r.txid })
          setIntent((prev) => (prev ? { ...prev, knownTxid: r.txid } : prev))
        } else if (!r.ok && r.reason === 'denied') {
          clearPendingPicture(hash) // nothing was paid
          payLockRef.current = false
          setIntent(null)
          setPhase('ready')
          setNotice('Payment cancelled. Your picture is still here.')
        } else if (!r.ok && r.reason === 'pocket_error') {
          setPayViaPocket(false)
          setNotice(r.message || 'Pocket couldn’t send — use the Cashtab link below.')
        }
      })
      setIntent(data)
      setPhase('paying')
    } catch {
      abortPayment(pay)
      payLockRef.current = false
      setNotice('Network hiccup — try again.')
    } finally {
      setStarting(false)
    }
  }, [readyHash])

  const paying = phase === 'paying' && intent
  useEffect(() => {
    if (!paying) return undefined
    return pollUntil(
      async (wsTxid) => {
        const { httpStatus, ok, data } = await askConfirm({
          hash: intent.hash,
          since: intent.preparedAt,
          txid: intent.knownTxid ?? wsTxid,
        })
        if (httpStatus === 429) return { backoff: true }
        if (data.status === 'set') {
          finish(intent.hash)
          return { done: true }
        }
        if (!ok) setNotice(data.error || 'Verification failed.')
        return undefined
      },
      {
        onWsAddress: intent.payAddress,
        wsThreadsTxid: true,
        maxLifetimeMs: 120_000,
        onLifetimeExpired: () =>
          setNotice('Still waiting. If you paid, reload this page in a minute and it will finish.'),
      },
    )
  }, [paying, intent, finish])

  const verifyManual = useCallback(async () => {
    const txid = txidInput.trim()
    if (!/^[0-9a-f]{64}$/i.test(txid)) {
      setNotice('Enter a valid 64-character transaction ID.')
      return
    }
    setNotice('Checking that transaction…')
    try {
      const { data } = await askConfirm({ hash: intent.hash, since: intent.preparedAt, txid })
      if (data.status === 'set') finish(intent.hash)
      else if (data.status === 'awaiting_payment') setNotice('That transaction doesn’t match this picture.')
      else setNotice(data.error || 'Could not verify that transaction.')
    } catch {
      setNotice('Network hiccup — try again.')
    }
  }, [txidInput, intent, finish])

  const removePicture = useCallback(async () => {
    const yes = await confirmDialog(
      `Remove your profile picture? Setting one again costs ${PRICE} XEC.`,
      { confirmLabel: 'Remove' },
    )
    if (!yes) return
    setRemoving(true)
    setNotice('')
    try {
      const res = await fetch('/api/profile/picture', { method: 'DELETE' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.ok) {
        setNotice(data.error || 'Could not remove the picture. Try again.')
        return
      }
      setCurrent(null)
      window.dispatchEvent(new CustomEvent('sessionChanged'))
      router.refresh()
    } catch {
      setNotice('Network hiccup — try again.')
    } finally {
      setRemoving(false)
    }
  }, [confirmDialog, router])

  const pickShape = useCallback(
    async (next) => {
      if (next === shape || shapeSavingRef.current) return
      const before = shape
      shapeSavingRef.current = true
      setShape(next)
      setNotice('')
      try {
        const res = await fetch('/api/profile/picture', {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ shape: next }),
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok || !data.ok) {
          setShape(before)
          setNotice(data.error || 'Could not change the shape. Try again.')
          return
        }
        window.dispatchEvent(new CustomEvent('sessionChanged'))
        router.refresh()
      } catch {
        setShape(before)
        setNotice('Network hiccup — try again.')
      } finally {
        shapeSavingRef.current = false
      }
    },
    [shape, router],
  )

  const show = (hash) => avatarRef({ avatar_hash: hash, avatar_shape: shape })
  const shapePicker = (
    <fieldset className="ppic-shapes">
      <legend>Shape</legend>
      {AVATAR_SHAPES.map((s) => (
        <label key={s} className={`ppic-shape${shape === s ? ' on' : ''}`}>
          <input
            type="radio"
            name="ppic-shape"
            value={s}
            checked={shape === s}
            onChange={() => void pickShape(s)}
          />
          <span className="ppic-shape-ic" style={{ borderRadius: AVATAR_RADIUS[s] }} aria-hidden />
          {s === 'circle' ? 'Circle' : 'Square'}
        </label>
      ))}
    </fieldset>
  )

  const rect = photo && view ? cropRect(photo, view) : null
  const scale = rect ? FRAME / rect.side : 1

  return (
    <section className="dashpanel ppic">
      <style>{CSS}</style>
      <h2 className="prof-panel-title">Profile picture</h2>

      {!handle ? (
        <p className="prof-panel-sub">
          Profile pictures are for handle owners.{' '}
          <Link href="/marketplace" className="ppic-link">
            Get a handle
          </Link>{' '}
          to add one. Already own one? Choose it as your display handle first.
        </p>
      ) : (
        <>
          {phase === 'idle' ? (
            <>
              <p className="prof-panel-sub">
                Shows next to your name across the site. {PRICE} XEC each time you set one; changing
                its shape or removing it is free.
              </p>
              <div className="ppic-row">
                {current ? <Avatar picture={show(current)} handle={handle} size={PREVIEW} gap={0} /> : <span className="ppic-empty" aria-hidden />}
                <button type="button" className="dashbtn" onClick={() => fileRef.current?.click()}>
                  {current ? 'Change picture' : 'Choose picture'}
                </button>
                {current ? (
                  <button type="button" className="linkbtn" onClick={() => void removePicture()} disabled={removing}>
                    {removing ? 'Removing…' : 'Remove'}
                  </button>
                ) : null}
              </div>
              {current ? shapePicker : null}
            </>
          ) : null}

          {phase === 'crop' && rect ? (
            <>
              <p className="prof-panel-sub">Drag to position it. Everyone sees what’s inside the {shape}.</p>
              <div
                className="ppic-frame"
                style={{ borderRadius: AVATAR_RADIUS[shape] }}
                role="group"
                aria-label="Position your picture. Use the arrow keys to move it."
                tabIndex={0}
                onKeyDown={onFrameKey}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerEnd}
                onPointerCancel={onPointerEnd}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={photo.url}
                  alt=""
                  draggable={false}
                  style={{
                    width: photo.w * scale,
                    height: photo.h * scale,
                    transform: `translate(${-rect.x * scale}px, ${-rect.y * scale}px)`,
                  }}
                />
              </div>
              <label className="ppic-zoom">
                <span>Zoom</span>
                <input
                  type="range"
                  min={1}
                  max={MAX_ZOOM}
                  step={0.01}
                  value={view.zoom}
                  disabled={uploading}
                  onChange={(e) => setView((v) => clampView(photo, { ...v, zoom: Number(e.target.value) }))}
                />
              </label>
              {shapePicker}
              <div className="ppic-row">
                <button type="button" className="dashbtn" onClick={() => void submitCrop()} disabled={uploading}>
                  {uploading ? 'Checking picture…' : 'Use this picture'}
                </button>
                <button type="button" className="linkbtn" onClick={reset} disabled={uploading}>
                  Cancel
                </button>
              </div>
            </>
          ) : null}

          {phase === 'ready' ? (
            <>
              <p className="prof-panel-sub">This is how you’ll look.</p>
              <div className="ppic-row">
                <Avatar picture={show(readyHash)} handle={handle} size={PREVIEW} gap={0} />
                <span className="byline" style={color ? { '--hc': color } : undefined}>
                  <Avatar picture={show(readyHash)} handle={handle} />
                  {handle}
                </span>
              </div>
              {shapePicker}
              <div className="ppic-row">
                <button type="button" className="dashbtn ppic-pay" onClick={() => void startPayment()} disabled={starting}>
                  <EcashIcon size={15} />
                  <span>{starting ? 'Starting…' : `Set picture · ${PRICE} XEC`}</span>
                </button>
                <button type="button" className="linkbtn" onClick={() => setPhase('crop')} disabled={starting}>
                  Back
                </button>
              </div>
            </>
          ) : null}

          {paying ? (
            payViaPocket ? (
              <p className="poll">Setting your picture…</p>
            ) : (
              <>
                <p className="prof-panel-sub">
                  Confirm <strong>{PRICE} XEC</strong> in Cashtab to set your picture.
                </p>
                <p className="poll">Waiting for payment…</p>
                <details className="manual">
                  <summary>Cashtab didn&apos;t open, or already paid?</summary>
                  <div style={{ textAlign: 'center', margin: '12px 0 0' }}>
                    <a href={intent.cashtabUrl} target="_blank" rel="noreferrer" className="ghost">
                      Open in Cashtab
                    </a>
                  </div>
                  <div className="manualrow">
                    <input
                      value={txidInput}
                      onChange={(e) => setTxidInput(e.target.value)}
                      placeholder="Paste the transaction ID"
                      spellCheck={false}
                    />
                    <button type="button" onClick={() => void verifyManual()} className="btn">
                      Verify
                    </button>
                  </div>
                </details>
                <div style={{ marginTop: '16px' }}>
                  <button type="button" className="linkbtn" onClick={reset}>
                    Cancel
                  </button>
                </div>
              </>
            )
          ) : null}

          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            hidden
            aria-label="Choose a profile picture"
            onChange={(e) => {
              pickFile(e.target.files?.[0])
              e.target.value = '' // so picking the same file again still fires
            }}
          />
        </>
      )}

      {notice ? (
        <p className="notice" role="status">
          {notice}
        </p>
      ) : null}
      {confirmDialogNode}
    </section>
  )
}

const CSS = `
.pow-feed .ppic-row{display:flex;align-items:center;flex-wrap:wrap;gap:16px;margin-top:16px;}
.pow-feed .ppic-link{color:var(--cyan);text-decoration:underline;}
.pow-feed .ppic-empty{flex:none;width:${PREVIEW}px;height:${PREVIEW}px;border-radius:50%;border:1px dashed var(--line);background:var(--panel2);}
.pow-feed .ppic-frame{position:relative;width:${FRAME}px;height:${FRAME}px;margin-top:16px;overflow:hidden;
  background:var(--panel2);box-shadow:0 0 0 2px var(--neon);cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none;}
.pow-feed .ppic-frame:active{cursor:grabbing;}
.pow-feed .ppic-frame:focus-visible{outline:2px solid var(--cyan);outline-offset:4px;}
.pow-feed .ppic-frame img{position:absolute;left:0;top:0;max-width:none;transform-origin:0 0;pointer-events:none;}
.pow-feed .ppic-zoom{display:flex;align-items:center;gap:12px;width:${FRAME}px;margin-top:16px;font-size:12px;color:var(--dim);}
.pow-feed .ppic-zoom input{flex:1;min-width:0;accent-color:var(--neon);}
.pow-feed .ppic-shapes{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin:16px 0 0;padding:0;border:0;min-width:0;}
.pow-feed .ppic-shapes legend{float:left;padding:0;margin-right:4px;font-size:12px;color:var(--dim);}
.pow-feed .ppic-shape{position:relative;display:inline-flex;align-items:center;gap:8px;min-height:36px;padding:0 14px;
  border:1px solid var(--line);border-radius:8px;font-size:13px;color:var(--dim);cursor:pointer;}
.pow-feed .ppic-shape input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer;}
.pow-feed .ppic-shape:hover,.pow-feed .ppic-shape.on{color:var(--text);}
.pow-feed .ppic-shape.on{border-color:var(--neon);}
.pow-feed .ppic-shape:has(:focus-visible){outline:2px solid var(--cyan);outline-offset:2px;}
.pow-feed .ppic-shape-ic{width:14px;height:14px;border:1.5px solid currentColor;}
.pow-feed .ppic-shape.on .ppic-shape-ic{color:var(--neon);background:currentColor;}
.pow-feed .ppic-pay{display:inline-flex;align-items:center;gap:8px;}
`
