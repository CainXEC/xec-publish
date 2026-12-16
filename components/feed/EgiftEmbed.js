'use client'

import { useState } from 'react'
import { egiftDesign } from '@/lib/egiftLinks'

/**
 * An eGift link (lib/egiftLinks) as a card: the gift design's own preview
 * picture, the same one a chat app shows for the link. The whole card opens the
 * gift in a new tab. Given no gift link it renders nothing.
 *
 * The picture comes straight from egift.cash and is named after the design only,
 * so the gift's key is never part of any request. If it can't load (a design
 * with no picture, the site is down) the card shrinks to its one line of text.
 */
export default function EgiftEmbed({ href }) {
  const [noPicture, setNoPicture] = useState(false)
  const design = egiftDesign(href)
  if (!design) return null
  return (
    // A click belongs to the card, not to the feed row underneath it.
    <div className="egift not-prose" onClick={(e) => e.stopPropagation()}>
      <style href="pow-egift" precedence="default">
        {EGIFT_CSS}
      </style>
      <a className="egift-card" href={href} target="_blank" rel="noopener noreferrer nofollow">
        {noPicture ? null : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            // It may already have failed before React took over the page.
            ref={(el) => {
              if (el?.complete && el.naturalWidth === 0) setNoPicture(true)
            }}
            className="egift-img"
            src={`https://egift.cash/og/${design}.jpg`}
            alt=""
            width={1200}
            height={630}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setNoPicture(true)}
          />
        )}
        <span className="egift-foot">
          <span>🎁 A gift is waiting inside</span>
          <span className="egift-host">egift.cash ↗</span>
        </span>
      </a>
    </div>
  )
}

// Doubled class: out-ranks the page's own link/image rules inside the card (see
// X_EMBED_CSS in XEmbed.js).
const EGIFT_CSS = `
.egift{margin:12px 0 0;max-width:550px;}
.egift.egift a.egift-card[href]{display:block;overflow:hidden;border:1px solid var(--line,#173a33);
  border-radius:12px;background:var(--panel2,#0a110f);color:var(--text,#d6fff0);text-decoration:none;
  text-shadow:none;text-align:start;hyphens:manual;}
.egift.egift a.egift-card[href]:hover{border-color:var(--cyan,#3df0ff);}
.egift.egift img.egift-img{display:block;width:100%;height:auto;aspect-ratio:1200/630;margin:0;border:0;
  border-radius:0;object-fit:cover;}
.egift .egift-foot{display:flex;align-items:center;justify-content:space-between;gap:12px;
  padding:10px 14px;font-size:13px;line-height:1.4;}
.egift .egift-host{flex:none;color:var(--dim,#5f8a7e);}
`
