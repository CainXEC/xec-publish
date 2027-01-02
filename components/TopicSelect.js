import { isTopic, TOPICS } from '@/lib/topics'

/** The topic menu: the write page, the draft preview and the admins' fix-it menu. */
export default function TopicSelect({ value, onChange, ...rest }) {
  return (
    <select value={isTopic(value) ? value : ''} onChange={(e) => onChange(e.target.value)} {...rest}>
      <option value="" disabled>
        Choose one
      </option>
      {TOPICS.map((t) => (
        <option key={t.id} value={t.id}>
          {t.label}
        </option>
      ))}
    </select>
  )
}
