'use client'

import { useActionState } from 'react'
import { blockSite, unblockSite } from '@/app/admin/links/actions'

/** The block form and list on /admin/links. */
export default function BlockedSites({ sites, initialSite }) {
  const [added, block, blocking] = useActionState(blockSite, null)
  const [removed, unblock, unblocking] = useActionState(unblockSite, null)
  const problem = added?.error || removed?.error

  return (
    <>
      <style>{CSS}</style>
      <form action={block} className="bs-form">
        <input
          name="site"
          aria-label="Site to block"
          placeholder="example.com"
          defaultValue={initialSite}
          autoCapitalize="none"
          spellCheck={false}
          required
        />
        <button type="submit" disabled={blocking}>{blocking ? 'Blocking…' : 'Block'}</button>
      </form>
      <p className="bs-msg" role="status">{problem || added?.ok || ''}</p>
      {sites.length === 0 ? (
        <div className="aq-empty">No sites blocked.</div>
      ) : (
        <ul className="bs-list">
          {sites.map((site) => (
            <li key={site}>
              <span>{site}</span>
              <form action={unblock}>
                <input type="hidden" name="site" value={site} />
                <button type="submit" disabled={unblocking}>Unblock</button>
              </form>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

const CSS = `
.pow-feed .bs-form{display:flex;gap:10px;margin:18px 0 0;}
.pow-feed .bs-form input{flex:1;min-width:0;min-height:44px;padding:8px 12px;border:1px solid var(--line);border-radius:9px;
  background:var(--panel);color:var(--text);font:inherit;font-size:16px;}
.pow-feed :is(.bs-form,.bs-list) button{min-height:44px;padding:8px 16px;border:1px solid var(--line);border-radius:9px;
  background:transparent;color:var(--text);font:inherit;font-size:13px;cursor:pointer;}
.pow-feed :is(.bs-form,.bs-list) button:hover:not(:disabled){border-color:var(--cyan);color:var(--cyan);}
.pow-feed .bs-msg{min-height:20px;margin:8px 0 14px;font-size:13px;color:var(--dim);}
.pow-feed .bs-list{list-style:none;margin:0;padding:0;}
.pow-feed .bs-list li{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 0;
  border-top:1px solid var(--line);overflow-wrap:anywhere;}
`
