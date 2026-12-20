"use client";

import { useEffect, useState } from "react";
import FeedBody from "@/components/feed/FeedBody";
import XEmbed from "@/components/feed/XEmbed";
import YouTubeEmbed from "@/components/feed/YouTubeEmbed";
import EgiftEmbed from "@/components/feed/EgiftEmbed";
import FeedImages from "@/components/feed/FeedImages";
import { extractImageHashes, stripImageMarkers, feedImageUrl } from "@/lib/feedImages";
import ArticleProse from "@/components/ArticleProse";
import { FEED_CSS } from "@/components/feed/feedTheme";
import { ARTICLE_CSS } from "@/app/posts/[slug]/articleTheme";
import { extractXPostId, stripXPostLink } from "@/lib/xLinks";
import { extractYouTubeId, stripYouTubeLink } from "@/lib/youtubeLinks";
import { extractEgiftHref, stripEgiftLink } from "@/lib/egiftLinks";
import { priceFeedPost } from "@/lib/feedPricing";

// One feed-style row: the text with embedded links stripped, then the embeds —
// the same decisions FeedPost makes.
// Sample pictures for the bench: drawn in the browser (they aren't in storage).
// Any other hash goes to the real bucket — a made-up one shows "unavailable".
export const SAMPLE_PICTURES: Record<string, [number, number, string]> = {
  ["1".repeat(64)]: [1600, 1000, "#2a7f62"],
  ["2".repeat(64)]: [900, 1400, "#7a3fb0"],
  ["3".repeat(64)]: [1200, 1200, "#b0563f"],
  ["4".repeat(64)]: [2000, 800, "#3f6fb0"],
};

function useSamplePictureUrls() {
  const [urls, setUrls] = useState<Record<string, string>>({});
  useEffect(() => {
    // Drawn a frame after mount (canvas needs the browser), then shown.
    const id = requestAnimationFrame(() => {
      const out: Record<string, string> = {};
      for (const [hash, [w, h, color]] of Object.entries(SAMPLE_PICTURES)) {
        const c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        const ctx = c.getContext("2d")!;
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = "#fff";
        ctx.font = `bold ${Math.round(Math.min(w, h) / 6)}px sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(`${w}×${h}`, w / 2, h / 2);
        out[hash] = c.toDataURL("image/jpeg", 0.8);
      }
      setUrls(out);
    });
    return () => cancelAnimationFrame(id);
  }, []);
  const ready = Object.keys(urls).length > 0;
  return { ready, urlFor: (hash: string) => urls[hash] ?? feedImageUrl(hash) };
}

function Row({ content }: { content: string }) {
  const samplePictures = useSamplePictureUrls();
  const xId = extractXPostId(content);
  const ytId = extractYouTubeId(content);
  const pictures = extractImageHashes(content);
  let text = ytId ? stripYouTubeLink(content) : content;
  if (xId) text = stripXPostLink(text);
  text = stripImageMarkers(stripEgiftLink(text));
  const priced = priceFeedPost(content, { action: "post" });
  return (
    <article style={{ padding: "14px 0", borderBottom: "1px solid var(--line)" }}>
      <div style={{ fontSize: 12, color: "var(--dim)" }}>
        {priced.ok ? `${priced.costXec} XEC` : ""}
        {priced.ok && priced.xEmbed ? " · 𝕏 +1,000" : ""}
        {priced.ok && priced.youtube ? " · 🎬 +1,000" : ""}
        {priced.ok && priced.images ? ` · 🖼 ${priced.images} +${(priced.images * 1000).toLocaleString()}` : ""}
      </div>
      {text ? (
        <p style={{ margin: "6px 0 0", whiteSpace: "pre-wrap" }}>
          <FeedBody text={text} />
        </p>
      ) : null}
      {pictures.length && samplePictures.ready ? (
        <FeedImages hashes={pictures} urlFor={samplePictures.urlFor} />
      ) : null}
      {ytId ? <YouTubeEmbed id={ytId} /> : null}
      {xId ? <XEmbed id={xId} /> : null}
      <EgiftEmbed href={extractEgiftHref(content)} />
    </article>
  );
}

export default function Bench({ samples, articleHtml }: { samples: string[]; articleHtml: string }) {
  const [draft, setDraft] = useState("");
  const [tried, setTried] = useState<string[]>([]);
  return (
    <div>
      <section className="pow-feed" style={{ minHeight: "auto" }}>
        <style>{FEED_CSS}</style>
        <div style={{ maxWidth: 640, margin: "0 auto", padding: 16 }}>
          <h2 style={{ fontWeight: 700 }}>Feed</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (draft.trim()) setTried((t) => [draft.trim(), ...t]);
              setDraft("");
            }}
            style={{ display: "flex", gap: 8, margin: "10px 0" }}
          >
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Paste a post with an X, YouTube or eGift link…"
              aria-label="Test post text"
              style={{ flex: 1, padding: 8, background: "var(--panel)", color: "var(--text)", border: "1px solid var(--line)", borderRadius: 8 }}
            />
            <button type="submit" style={{ padding: "8px 12px", border: "1px solid var(--line)", borderRadius: 8 }}>
              Try
            </button>
          </form>
          {[...tried, ...samples].map((c, i) => (
            <Row key={`${i}-${c}`} content={c} />
          ))}
        </div>
      </section>
      <section className="pow-article">
        <style>{ARTICLE_CSS}</style>
        <div style={{ maxWidth: 760, margin: "0 auto", padding: 16 }}>
          <h2 style={{ fontWeight: 700 }}>Article</h2>
          <ArticleProse html={articleHtml} />
        </div>
      </section>
    </div>
  );
}
