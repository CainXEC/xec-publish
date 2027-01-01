import Link from 'next/link'

/** Top of every admin page: back to the list of them (/admin). */
export default function AdminBack() {
  return (
    <p style={{ margin: '18px 0 0', fontSize: '13px' }}>
      <Link href="/admin" className="back">← Admin</Link>
    </p>
  )
}
