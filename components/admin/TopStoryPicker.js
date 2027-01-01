'use client'

import { useActionState } from 'react'
import Link from 'next/link'
import { clearTopStory, setTopStory } from '@/app/admin/top-story/actions'
import { articleRouteFor } from '@/lib/searchResults'

/** The current pick, a box for any article's link, and the newest articles. */
export default function TopStoryPicker({ current, recent, initialArticle }) {
  // One action for every button, so the message is always about the last thing done.
  const [result, act, busy] = useActionState(
    (prev, form) => (form.get('clear') ? clearTopStory() : setTopStory(prev, form)),
    null,
  )

  return (
    <>
      <style>{CSS}</style>
      <section className="ts-now">
        {current ? (
          <>
            <Link href={articleRouteFor(current.slug, current.legacy)}>{current.title}</Link>
            {current.published ? null : <span className="ts-note">Unpublished, so it isn’t showing.</span>}
            <form action={act}>
              <button type="submit" name="clear" value="1" disabled={busy}>Remove</button>
            </form>
          </>
        ) : (
          <span className="ts-note">No top story right now.</span>
        )}
      </section>
      <form action={act} className="ts-form">
        <input
          name="article"
          aria-label="Article link"
          placeholder="Paste an article’s link"
          defaultValue={initialArticle}
          autoCapitalize="none"
          spellCheck={false}
          required
        />
        <button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Make top story'}</button>
      </form>
      <p className="ts-msg" role="status">{result?.error || result?.ok || ''}</p>
      <h2 className="ts-h">Newest articles</h2>
      <ul className="ts-list">
        {recent.map((a) => (
          <li key={a.slug}>
            <Link href={articleRouteFor(a.slug, a.legacy)}>{a.title}</Link>
            {current?.slug === a.slug ? (
              <span className="ts-note">Top story</span>
            ) : (
              <form action={act}>
                <input type="hidden" name="article" value={a.slug} />
                <button type="submit" disabled={busy} aria-label={`Make “${a.title}” the top story`}>Make top story</button>
              </form>
            )}
          </li>
        ))}
      </ul>
    </>
  )
}

const CSS = `
.pow-feed .ts-page{padding-top:28px;}
.pow-feed .ts-page h1{margin:0 0 8px;font-size:22px;font-weight:700;}
.pow-feed .ts-page h1+p{margin:0;font-size:13.5px;line-height:1.6;color:var(--dim);}
.pow-feed .ts-now{display:flex;flex-wrap:wrap;align-items:center;gap:8px 14px;margin:18px 0 0;padding:16px;
  border:1px solid var(--line);border-radius:12px;background:var(--panel);}
.pow-feed .ts-now a{flex:1;min-width:180px;font-family:Georgia,'Iowan Old Style','Times New Roman',serif;
  font-size:20px;line-height:1.3;color:var(--text);overflow-wrap:anywhere;}
.pow-feed .ts-note{font-size:13px;color:var(--dim);}
.pow-feed .ts-form{display:flex;flex-wrap:wrap;gap:10px;margin:14px 0 0;}
.pow-feed .ts-form input{flex:1;min-width:200px;min-height:44px;padding:8px 12px;border:1px solid var(--line);border-radius:9px;
  background:var(--panel);color:var(--text);font:inherit;font-size:16px;}
.pow-feed :is(.ts-now,.ts-form,.ts-list) button{min-height:44px;padding:8px 16px;border:1px solid var(--line);border-radius:9px;
  background:transparent;color:var(--text);font:inherit;font-size:13px;white-space:nowrap;cursor:pointer;}
.pow-feed :is(.ts-now,.ts-form,.ts-list) button:hover:not(:disabled){border-color:var(--cyan);color:var(--cyan);}
.pow-feed .ts-msg{min-height:20px;margin:8px 0 14px;font-size:13px;color:var(--dim);}
.pow-feed .ts-h{margin:0 0 8px;font-size:13px;font-weight:700;color:var(--dim);}
.pow-feed .ts-list{list-style:none;margin:0;padding:0;}
.pow-feed .ts-list li{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:65px;padding:10px 0;
  border-top:1px solid var(--line);}
.pow-feed .ts-list a{min-width:0;color:var(--text);font-family:Georgia,'Iowan Old Style','Times New Roman',serif;
  font-size:16px;line-height:1.35;overflow-wrap:anywhere;}
`
