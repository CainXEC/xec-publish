'use client'

import { useEffect, useState } from 'react'
import { clearTopStory, isTopStory, setTopStory } from '@/app/admin/top-story/actions'
import { TOP_STORY_CHANGED } from '@/lib/articleRailMemory'

/** Beside an article's share buttons, for admins: puts the article in the front
 *  page's big spot, or takes it out. */
export default function TopStoryButton({ slug, className }) {
  const [on, setOn] = useState(null) // null until we know
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')

  useEffect(() => {
    let alive = true
    isTopStory(slug)
      .then((v) => alive && setOn(v))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [slug])

  if (on === null) return null

  const toggle = async () => {
    setBusy(true)
    setProblem('')
    try {
      const form = new FormData()
      form.set('article', slug)
      const res = on ? await clearTopStory() : await setTopStory(null, form)
      if (res.error) {
        setProblem(res.error)
      } else {
        setOn(!on)
        window.dispatchEvent(new Event(TOP_STORY_CHANGED))
      }
    } catch {
      setProblem('Couldn’t save')
    }
    setBusy(false)
  }

  return (
    <button type="button" className={className} onClick={() => void toggle()} disabled={busy} title={problem || undefined}>
      {busy ? 'Saving…' : problem ? 'Didn’t save. Try again' : on ? 'Remove top story' : 'Make top story'}
    </button>
  )
}
