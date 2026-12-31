'use client'
// =============================================================================
//  ArticleAudioPlayer.js — plays an article's recording (lib/articleAudio).
//
//  mode "full"   the whole recording, for someone who can read the whole article
//       "sample" the opening, then a nudge to unlock
//       "draft"  the author's latest recording, before it's paid for
//
//  The server decides what's actually served (app/api/posts/audio), so a wrong
//  mode can only fail to play, never leak. Lengths come from the server too:
//  browsers misjudge some MP3s.
//
//  Colors come from the host theme's variables (.pow-article / .pow-feed).
// =============================================================================

import { useRef, useState } from 'react'
import { formatDuration, sampleSeconds } from '@/lib/articleAudioRules'

const SPEEDS = [1, 1.25, 1.5, 2]
// Spoken after every sample: the preview is over, unlock to hear the rest.
const SAMPLE_END_SRC = '/audio/sample-end.mp3'
const QUERY = { full: '?full=1', sample: '', draft: '?draft=1' }

export default function ArticleAudioPlayer(props) {
  // A new mode or recording is a different file: start over. This is what turns
  // the sample into the full recording the moment the article unlocks.
  return <Player key={`${props.postId}:${props.mode}:${props.version ?? ''}`} {...props} />
}

function Player({ postId, durationS, mode, version = '' }) {
  const audioRef = useRef(null)
  const failedAtRef = useRef(null)
  // The spoken ending is playing (or has played) in place of the sample. It uses
  // the SAME <audio> element: phones only let one the listener started keep going.
  const atEndingRef = useRef(false)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [speed, setSpeed] = useState(1)
  const [ended, setEnded] = useState(false)
  const [failed, setFailed] = useState(false)

  const isSample = mode === 'sample'
  const length = isSample ? sampleSeconds(durationS) : Number(durationS) || 0
  const src =
    `/api/posts/audio/${encodeURIComponent(postId)}${QUERY[mode]}` +
    (version ? `&v=${encodeURIComponent(version)}` : '')

  // Load the recording (again) and carry on from `at` seconds.
  function reload(el, at) {
    atEndingRef.current = false
    failedAtRef.current = null
    setFailed(false)
    setTime(at)
    el.src = src
    el.load()
    if (at > 0) el.addEventListener('loadedmetadata', () => { el.currentTime = at }, { once: true })
  }

  function playEnding(el) {
    atEndingRef.current = true
    el.src = SAMPLE_END_SRC
    el.play().catch(() => {})
  }

  function toggle() {
    const el = audioRef.current
    if (!el) return
    if (!el.paused) {
      el.pause()
      return
    }
    setEnded(false)
    if (atEndingRef.current) reload(el, 0)
    // The network dropped: load it again.
    else if (failedAtRef.current != null) reload(el, failedAtRef.current)
    el.playbackRate = speed
    // Rejects if paused before it starts, or on an error onError already handles.
    el.play().catch(() => {})
  }

  function seek(e) {
    const t = Number(e.target.value)
    setTime(t)
    setEnded(false)
    const el = audioRef.current
    if (!el) return
    if (atEndingRef.current) reload(el, t)
    else el.currentTime = t
  }

  function nextSpeed() {
    const s = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]
    setSpeed(s)
    if (audioRef.current) audioRef.current.playbackRate = s
  }

  // Both places a reader meets the paywall mark it with id="unlock".
  function goToUnlock() {
    audioRef.current?.pause()
    const card = document.getElementById('unlock')
    card?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    card?.querySelector('button, a')?.focus({ preventScroll: true })
  }

  return (
    <div className="aplayer" role="group" aria-label="Article audio">
      <style>{PLAYER_CSS}</style>
      <audio
        ref={audioRef}
        src={src}
        preload="none"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(e) => {
          if (failedAtRef.current == null && !atEndingRef.current) setTime(e.currentTarget.currentTime)
        }}
        onEnded={(e) => {
          setPlaying(false)
          setEnded(true)
          if (isSample && !atEndingRef.current) playEnding(e.currentTarget)
        }}
        onError={() => {
          // A missing ending is no loss: the note says the same thing.
          if (atEndingRef.current) return
          failedAtRef.current = time
          setPlaying(false)
          setFailed(true)
        }}
      />
      <button type="button" className="aplayer-play" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'}>
        <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
          {playing ? <path d="M6 5h4v14H6zM14 5h4v14h-4z" /> : <path d="M8 5v14l11-7z" />}
        </svg>
      </button>
      <div className="aplayer-main">
        <div className="aplayer-top">
          <span className="aplayer-label">
            {isSample ? 'Sample' : 'Listen'}
          </span>
          <span className="aplayer-time">
            {formatDuration(Math.min(time, length))} / {formatDuration(length)}
          </span>
        </div>
        <input
          type="range"
          className="aplayer-seek"
          min={0}
          max={length || 1}
          step={0.1}
          value={Math.min(time, length)}
          onChange={seek}
          aria-label="Position"
          aria-valuetext={`${formatDuration(time)} of ${formatDuration(length)}`}
        />
        {failed ? (
          <p className="aplayer-note" role="alert">Couldn’t play the audio. Press play to try again.</p>
        ) : isSample ? (
          <div className="aplayer-more">
            <p className="aplayer-note" aria-live="polite">
              {ended ? 'That’s the end of the sample. ' : ''}
              The full recording is {formatDuration(durationS)}.
            </p>
            <button type="button" className={`aplayer-unlock${ended ? ' on' : ''}`} onClick={goToUnlock}>
              Unlock to hear it all
            </button>
          </div>
        ) : null}
      </div>
      <button
        type="button"
        className="aplayer-speed"
        onClick={nextSpeed}
        aria-label={`Playback speed ${speed}×`}
      >
        {speed}×
      </button>
    </div>
  )
}

const PLAYER_CSS = `
.aplayer{display:flex;align-items:center;gap:14px;margin:18px 0 0;padding:12px 14px;border:1px solid var(--line);
  border-radius:12px;background:var(--panel);color:var(--text);}
.aplayer-play{flex:none;display:grid;place-items:center;width:44px;height:44px;border-radius:50%;cursor:pointer;
  border:1px solid var(--neon);background:transparent;color:var(--neon);transition:background .15s,color .15s;}
.aplayer-play:hover{background:var(--neon);color:var(--bg);}
.aplayer-main{flex:1;min-width:0;}
.aplayer-top{display:flex;justify-content:space-between;gap:12px;font-size:13px;}
.aplayer-label{font-weight:700;}
.aplayer-time{flex:none;color:var(--dim);font-variant-numeric:tabular-nums;}
.aplayer-seek{display:block;width:100%;height:24px;margin:2px 0 0;accent-color:var(--neon);cursor:pointer;}
.aplayer .aplayer-note{margin:2px 0 0;font-size:12px;line-height:1.45;color:var(--dim);}
.aplayer-more{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 12px;}
.aplayer-unlock{min-height:40px;padding:6px 14px;border:1px solid var(--neon);border-radius:9px;background:transparent;
  color:var(--neon);font:inherit;font-size:12px;font-weight:700;cursor:pointer;transition:background .15s,color .15s;}
.aplayer-unlock:hover,.aplayer-unlock.on{background:var(--neon);color:var(--bg);}
.aplayer-speed{flex:none;min-width:48px;height:36px;border:1px solid var(--line);border-radius:8px;cursor:pointer;
  background:transparent;color:var(--dim);font:inherit;font-size:12px;font-variant-numeric:tabular-nums;}
.aplayer-speed:hover{border-color:var(--cyan);color:var(--cyan);}
.aplayer button:focus-visible{outline:2px solid var(--cyan);outline-offset:2px;}
`
