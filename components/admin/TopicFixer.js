'use client'

import { useEffect, useState } from 'react'
import TopicSelect from '@/components/TopicSelect'
import { articleTopic, setArticleTopic } from '@/app/admin/topics/actions'
import { RAIL_CHANGED } from '@/lib/articleRailMemory'

/** Beside an article's share buttons, for admins: corrects its front page topic. */
export default function TopicFixer({ postId, className }) {
  const [topic, setTopic] = useState(undefined) // undefined until we know
  const [state, setState] = useState('idle') // idle | saving | failed

  useEffect(() => {
    let alive = true
    articleTopic(postId)
      .then((t) => alive && setTopic(t))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [postId])

  if (topic === undefined) return null

  const change = async (next) => {
    const before = topic
    setTopic(next)
    setState('saving')
    const res = await setArticleTopic(postId, next).catch(() => ({ error: 'failed' }))
    if (res.error) setTopic(before)
    else window.dispatchEvent(new Event(RAIL_CHANGED))
    setState(res.error ? 'failed' : 'idle')
  }

  return (
    <label className={className}>
      {state === 'saving' ? 'Saving… ' : state === 'failed' ? 'Didn’t save. Topic ' : 'Topic '}
      <TopicSelect
        value={topic}
        onChange={(t) => void change(t)}
        disabled={state === 'saving'}
        style={{ background: 'var(--panel)', color: 'inherit', font: 'inherit', border: '1px solid var(--line)', borderRadius: 6, padding: '2px 4px' }}
      />
    </label>
  )
}
