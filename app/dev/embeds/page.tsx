// =============================================================================
//  app/dev/embeds/page.tsx  (DEV ONLY)
//  Media-embed bench: X post and eGift cards (and YouTube) exactly as the feed and an
//  article body render them — feed CSS + XEmbed, and an article run through the
//  REAL publish transform + read sanitizer + ArticleProse — so embeds can be
//  eyeballed in both themes without paying to post. Paste any such URL to
//  try it. Returns 404 in production (same convention as /dev/cards).
// =============================================================================
import { notFound } from "next/navigation";
import { transformArticleBodyLinks } from "@/lib/articleBodyLinks";
import { sanitizePostBodyHtml } from "@/lib/sanitizePostBodyHtml";
import Bench from "./Bench";

export const metadata = { title: "embed bench" };

// Made-up keys: these draw the card but hold no gift.
const gift = (design: string) => `https://egift.cash/${design}/#1.8.AAAAAAAAAAAAAAAAAAAAAA.${design}.SGVsbG8`;

// X: a photo post, a video post, a text-only post, and an id that doesn't exist.
const SAMPLES = [
  "https://x.com/TheEllenShow/status/440322224407314432",
  "https://x.com/elonmusk/status/1585341984679469056",
  "https://twitter.com/jack/status/20",
  "https://x.com/nobody/status/1",
];
// Pictures: 1–4 sample pictures (drawn by the bench), and one that isn't stored.
const pic = (c: string) => `[image:${c.repeat(64)}]`;
const PICTURES = [
  `One picture, kept at its own shape.\n\n${pic("1")}`,
  `Two side by side\n\n${pic("1")}\n${pic("2")}`,
  `Three: one big, two stacked\n\n${pic("2")}\n${pic("3")}\n${pic("4")}`,
  `Four in a grid\n\n${pic("1")}\n${pic("2")}\n${pic("3")}\n${pic("4")}`,
  `${pic("1")}`,
  `The same picture four times (pays 4×)\n\n${pic("3")}\n${pic("3")}\n${pic("3")}\n${pic("3")}`,
  `A picture that was removed\n\n${pic("e")}`,
];
const GIFTS = [
  `Happy birthday @cain! ${gift("terminal")}`,
  `Two gifts, and a plain link to egift.cash: ${gift("inkwash")} ${gift("signal")}`,
  gift("no-such-design"),
];

const ARTICLE =
  "<p>An article that quotes a post inline: as <strong>Ellen</strong> put it " +
  `${SAMPLES[0]} — and then carries on.</p>` +
  `<p>${SAMPLES[2]}</p>` +
  "<p>A YouTube link on its own line still embeds a player:</p>" +
  "<p>https://youtu.be/dQw4w9WgXcQ</p>" +
  "<p>A picture placed in the article (an existing upload; tap it to enlarge):</p>" +
  '<div class="pimg-slot" data-image="374fbc14f10394d7e4400adda881b553a3c15cbe6da3f27fa0f6270a43813070"></div>' +
  "<p>And one whose file was removed:</p>" +
  `<div class="pimg-slot" data-image="${"e".repeat(64)}"></div>` +
  `<p>And a gift for whoever read this far: ${gift("terminal")}</p><p>The end.</p>`;

export default function DevEmbedsPage() {
  if (process.env.NODE_ENV === "production") notFound();
  const articleHtml = sanitizePostBodyHtml(transformArticleBodyLinks(ARTICLE), { images: "all" });
  return <Bench samples={[...PICTURES, ...GIFTS, `Best photo ever, still. ${SAMPLES[0]}`, ...SAMPLES.slice(1)]} articleHtml={articleHtml} />;
}
