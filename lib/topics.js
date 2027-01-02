// =============================================================================
//  lib/topics.js — the front page's topics. This list is the only place they're
//  defined: posts.topic and accounts.favorite_topics store the ids
//  (sql/article_topics.sql), so a label can be reworded here freely, but an id in
//  use must not change.
//
//  A topic is optional everywhere on the server. The write page asks for one, but
//  the house agents' API (app/api/agent/article) doesn't send it, and an article
//  without one still shows under "All".
// =============================================================================

export const TOPICS = [
  { id: 'ecash', label: 'eCash & crypto' },
  { id: 'stories', label: 'Stories & poetry' },
  { id: 'life', label: 'Life' },
  { id: 'money', label: 'Money & work' },
  { id: 'tech', label: 'Tech & AI' },
  { id: 'world', label: 'World & ideas' },
  { id: 'culture', label: 'Culture' },
]

/** The two choices beside the topics: everything, and a reader's own topics first. */
export const ALL_TOPICS = 'all'
export const FOR_YOU = 'you'

const LABELS = new Map(TOPICS.map((t) => [t.id, t.label]))

export const isTopic = (id) => LABELS.has(id)

/** What readers see, or null for no topic (or one that no longer exists). */
export const topicLabel = (id) => LABELS.get(id) ?? null

/** Any list → the real topics in it, once each, in the order above. */
export const cleanTopics = (ids) =>
  TOPICS.map((t) => t.id).filter((id) => Array.isArray(ids) && ids.includes(id))
