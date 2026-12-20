import { Node } from '@tiptap/core'
import { feedImageUrl } from '@/lib/feedImages'
import { ARTICLE_IMAGE_SLOT_CLASS, isPictureHash } from '@/lib/articleImages'

// =============================================================================
//  ArticleImage — a picture block in the article editor (lib/articleImages).
//
//  Stored as the empty placeholder `<div class="pimg-slot" data-image="<hash>">`
//  — never an <img> — so an article can only ever show pictures uploaded (and
//  safety-checked) through app/api/feed/images. In the editor it draws the
//  picture itself; on the reader side lib/sanitizePostBodyHtml does that, for
//  paid pictures only. Select it and press Backspace to remove it; drag it to
//  move it.
// =============================================================================

const hashOf = (el) => {
  const h = (el.getAttribute('data-image') || '').trim()
  return isPictureHash(h) ? h : null
}

export const ArticleImage = Node.create({
  name: 'articleImage',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,

  addAttributes() {
    return {
      hash: {
        default: null,
        parseHTML: hashOf,
        // Written by renderHTML below, in the canonical attribute order.
        renderHTML: () => ({}),
      },
    }
  },

  parseHTML() {
    return [
      {
        tag: `div.${ARTICLE_IMAGE_SLOT_CLASS}[data-image]`,
        // A placeholder without a valid hash isn't a picture: don't match it.
        getAttrs: (el) => (hashOf(el) ? null : false),
      },
    ]
  },

  renderHTML({ node }) {
    return ['div', { class: ARTICLE_IMAGE_SLOT_CLASS, 'data-image': node.attrs.hash }]
  },

  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('div')
      dom.className = 'rte-pimg'
      const img = document.createElement('img')
      img.src = feedImageUrl(node.attrs.hash)
      img.alt = ''
      // The whole block is the drag handle; a native image drag would fight it.
      img.draggable = false
      img.addEventListener('error', () => {
        dom.classList.add('rte-pimg-gone')
        dom.textContent = 'Picture unavailable'
      })
      dom.append(img)
      return { dom }
    }
  },
})
