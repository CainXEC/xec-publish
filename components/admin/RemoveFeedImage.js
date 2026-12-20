'use client'

import { useState, useTransition } from 'react'
import { removeFeedImage } from '@/app/admin/images/actions'

/**
 * Remove control for one picture on /admin/images. Two taps (remove… → yes,
 * remove it) so a stray tap can't take a picture down. The server action
 * re-checks that the viewer is an admin.
 */
export default function RemoveFeedImage({ hash }) {
  const [armed, setArmed] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const [pending, startTransition] = useTransition()

  if (done) return <div className="aq-done">removed ✓</div>

  const remove = () => {
    setError('')
    startTransition(async () => {
      const res = await removeFeedImage(hash)
      if (res?.error) setError(res.error)
      else setDone(true)
    })
  }

  return (
    <div className="aq-actions">
      {armed ? (
        <>
          <button type="button" className="aq-btn danger" onClick={remove} disabled={pending}>
            {pending ? 'removing…' : 'yes, remove it'}
          </button>
          <button type="button" className="aq-btn" onClick={() => setArmed(false)} disabled={pending}>
            cancel
          </button>
        </>
      ) : (
        <button type="button" className="aq-btn" onClick={() => setArmed(true)}>
          remove…
        </button>
      )}
      {error ? <div className="aq-error">{error}</div> : null}
    </div>
  )
}
