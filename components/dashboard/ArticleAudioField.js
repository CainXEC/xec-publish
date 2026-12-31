'use client'
// The article editor's "Audio" field: upload, hear, replace or remove the
// article's one recording. Saved the moment it's uploaded, separately from the
// text; readers get it once it's paid for (lib/articleAudio).

import { useEffect, useId, useRef, useState } from 'react'
import ArticleAudioPlayer from '@/components/ArticleAudioPlayer'
import {
  ARTICLE_AUDIO_MAX_BYTES,
  ARTICLE_AUDIO_MIN_FEE_XEC,
  ARTICLE_AUDIO_XEC_PER_MB,
} from '@/lib/articleAudioRules'

const xec = (n) => `${n.toLocaleString('en-US')} XEC`

async function call(url, options) {
  const res = await fetch(url, { cache: 'no-store', ...options })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || !data.ok) throw new Error(data.error || 'Something went wrong. Try again.')
  return data
}

const postJson = (url, body) =>
  call(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

/** Send the file straight to storage. XHR because fetch can't report progress. */
function sendFile(url, file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', url)
    // Some systems label MP3s "audio/mp3", which the bucket refuses.
    xhr.setRequestHeader('Content-Type', 'audio/mpeg')
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100))
    }
    const failed = () => reject(new Error('The upload didn’t go through. Try again.'))
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : failed())
    xhr.onerror = failed
    xhr.send(file)
  })
}

/**
 * @param {{ postId: string | null, ensureSaved: () => Promise<string>,
 *   onBusyChange: (busy: boolean) => void }} props
 */
export default function ArticleAudioField({ postId, ensureSaved, onBusyChange }) {
  const labelId = useId()
  const inputRef = useRef(null)
  const [savedId, setSavedId] = useState(postId)
  const [audio, setAudio] = useState(null)
  const [status, setStatus] = useState('') // what's happening now; '' = idle
  const [error, setError] = useState('')

  useEffect(() => {
    if (!postId) return
    let alive = true
    call(`/api/article-audio?postId=${encodeURIComponent(postId)}`)
      .then((d) => alive && setAudio(d.audio))
      .catch((e) => alive && setError(e.message))
    return () => {
      alive = false
    }
  }, [postId])

  async function run(work) {
    setError('')
    onBusyChange(true)
    try {
      await work()
    } catch (e) {
      setError(e.message)
    } finally {
      setStatus('')
      onBusyChange(false)
    }
  }

  function onPick(e) {
    const file = e.target.files?.[0]
    e.target.value = '' // so picking the same file again still counts
    if (!file) return
    if (!/\.mp3$/i.test(file.name) && !/^audio\/(mpeg|mp3)$/.test(file.type)) {
      setError('Use an MP3 file.')
      return
    }
    if (file.size > ARTICLE_AUDIO_MAX_BYTES) {
      setError('That recording is too big (50 MB max).')
      return
    }
    void run(async () => {
      setStatus('Saving draft…')
      const id = await ensureSaved()
      setSavedId(id)
      setStatus('Uploading… 0%')
      const start = await postJson('/api/article-audio', {
        postId: id,
        filename: file.name,
        bytes: file.size,
      })
      await sendFile(start.uploadUrl, file, (pct) => setStatus(`Uploading… ${pct}%`))
      setStatus('Checking the file…')
      const done = await postJson('/api/article-audio/finish', { id: start.id })
      setAudio(done.audio)
    })
  }

  function onRemove() {
    const warning = audio.paid
      ? 'Remove this recording? You’ve paid for it, and adding one later has to be paid for again.'
      : 'Remove this recording?'
    if (!window.confirm(warning)) return
    void run(async () => {
      setStatus('Removing…')
      const d = await call(`/api/article-audio?postId=${encodeURIComponent(savedId)}`, {
        method: 'DELETE',
      })
      setAudio(d.audio)
    })
  }

  return (
    <div className="pf-field" role="group" aria-labelledby={labelId}>
      <style>{FIELD_CSS}</style>
      <span id={labelId} className="pf-label">
        Audio <span className="pf-sub">(optional: a recording of the article)</span>
      </span>

      {audio ? (
        <>
          <ArticleAudioPlayer
            postId={savedId}
            durationS={audio.durationS}
            mode="draft"
            version={audio.id}
          />
          <p className="pf-hint af-name">
            {audio.filename} ·{' '}
            {audio.paid ? 'paid for' : `${xec(audio.feeXec)}, paid when you publish or save changes`}
          </p>
        </>
      ) : null}

      <div className="af-row">
        <input ref={inputRef} type="file" accept=".mp3,audio/mpeg" hidden onChange={onPick} />
        <button
          type="button"
          className="af-btn"
          disabled={Boolean(status)}
          onClick={() => inputRef.current?.click()}
        >
          {audio ? 'Replace' : 'Upload MP3'}
        </button>
        {audio ? (
          <button type="button" className="af-btn" disabled={Boolean(status)} onClick={onRemove}>
            Remove
          </button>
        ) : null}
        <span className="pf-status" role="status">{status}</span>
      </div>
      {error ? (
        <p className="pf-error" role="alert">{error}</p>
      ) : null}
      <p className="pf-hint">
        MP3 up to 50 MB · {xec(ARTICLE_AUDIO_XEC_PER_MB)} per MB, at least{' '}
        {xec(ARTICLE_AUDIO_MIN_FEE_XEC)} · Readers who haven’t unlocked the article hear the first 30
        seconds
      </p>
    </div>
  )
}

const FIELD_CSS = `
.pow-feed .af-row{display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin-top:10px;}
.pow-feed .af-btn{min-height:40px;padding:8px 16px;border:1px solid var(--line);border-radius:9px;background:transparent;
  color:var(--text);font:inherit;font-size:13px;cursor:pointer;transition:border-color .15s,color .15s;}
.pow-feed .af-btn:hover:not(:disabled){border-color:var(--cyan);color:var(--cyan);}
.pow-feed .af-btn:disabled{opacity:.5;cursor:default;}
.pow-feed .af-name{overflow-wrap:anywhere;}
`
