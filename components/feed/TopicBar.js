'use client'
// =============================================================================
//  TopicBar.js — the front page's topic buttons, and the reader's own topics.
//
//  One button per topic shows only that; "All" shows everything. "For you" puts the
//  reader's favorite topics first. With none picked it opens the picker instead, and
//  nothing changes until they pick some, so the front page stays as it is for anyone
//  who never touches this.
//
//  Given `sort` (the slim side column, where nine buttons took three rows) it's one
//  line of words instead: All, For you, a Topics menu, and the sort menu at the end.
// =============================================================================

import { useEffect, useRef, useState } from 'react'
import TextMenu from '@/components/feed/TextMenu'
import { saveFavoriteTopics } from '@/lib/favoriteTopics'
import { ALL_TOPICS, FOR_YOU, isTopic, topicLabel, TOPICS } from '@/lib/topics'

const YOU = { id: FOR_YOU, label: 'For you' }
const ALL = { id: ALL_TOPICS, label: 'All' }
const CHOICES = [YOU, ALL, ...TOPICS]

export default function TopicBar({ topic, favorites, onPick, sort = null }) {
  const [draft, setDraft] = useState(null) // the picker's choices; null = closed
  const [state, setState] = useState('idle') // idle | saving | failed
  const forYou = useRef(null)
  const row = useRef(null)

  // On a phone the buttons are one sliding row: bring the chosen one to the middle.
  useEffect(() => {
    const chip = row.current?.querySelector('[aria-pressed="true"]')
    if (!chip) return
    const a = row.current.getBoundingClientRect()
    const b = chip.getBoundingClientRect()
    row.current.scrollLeft += b.left + b.width / 2 - (a.left + a.width / 2)
  }, [topic])

  const edit = () => {
    setDraft(favorites)
    setState('idle')
  }
  const pick = (id) => {
    if (id === FOR_YOU && favorites.length === 0 && !draft) return edit()
    setDraft(null)
    onPick(id)
  }
  const toggle = (id) => setDraft((d) => (d.includes(id) ? d.filter((t) => t !== id) : [...d, id]))
  const done = async () => {
    setState('saving')
    try {
      await saveFavoriteTopics(draft)
    } catch {
      setState('failed')
      return
    }
    setState('idle')
    setDraft(null)
    onPick(FOR_YOU)
    forYou.current?.focus()
  }

  const button = (c, className) => (
    <button
      key={c.id}
      ref={c.id === FOR_YOU ? forYou : undefined}
      type="button"
      className={className}
      aria-pressed={topic === c.id}
      onClick={() => pick(c.id)}
    >
      {c.label}
    </button>
  )

  return (
    <div className="np-topics">
      {sort ? (
        <div className="np-tabs">
          {[ALL, YOU].map((c) => button(c, 'np-tab'))}
          <TextMenu
            name="Topic"
            label={topicLabel(topic) ?? 'Topics'}
            value={isTopic(topic) ? topic : ''}
            onChange={pick}
            className={`np-tab${isTopic(topic) ? ' on' : ''}`}
          >
            <option value="" disabled hidden>Topics</option>
            {TOPICS.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </TextMenu>
          {sort}
        </div>
      ) : (
        <div className="np-chips" role="group" aria-label="Topics" ref={row}>
          {CHOICES.map((c) => button(c, 'np-chip'))}
        </div>
      )}
      {draft ? (
        <div className="np-pick">
          <p className="np-pick-q">Pick the topics you like. Their stories come first, and nothing is hidden.</p>
          <div className="np-chips np-pick-chips" role="group" aria-label="Your topics">
            {TOPICS.map((t) => (
              <button
                key={t.id}
                type="button"
                className="np-chip"
                aria-pressed={draft.includes(t.id)}
                onClick={() => toggle(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div className="np-pick-end">
            <span role="status">{state === 'failed' ? 'Couldn’t save. Try again.' : ''}</span>
            <button type="button" className="np-pick-btn" onClick={() => setDraft(null)}>
              Cancel
            </button>
            <button type="button" className="np-pick-btn np-pick-done" onClick={() => void done()} disabled={state === 'saving'}>
              {state === 'saving' ? 'Saving…' : 'Done'}
            </button>
          </div>
        </div>
      ) : topic === FOR_YOU ? (
        <p className="np-yours">
          <span>First: {favorites.map(topicLabel).join(', ')}</span>
          <button type="button" onClick={edit}>
            Change
          </button>
        </p>
      ) : null}
    </div>
  )
}
