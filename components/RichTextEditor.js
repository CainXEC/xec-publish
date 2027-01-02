'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import Heading from '@tiptap/extension-heading'
import StarterKit from '@tiptap/starter-kit'
import TextAlign from '@tiptap/extension-text-align'
import { CharacterCount } from '@tiptap/extensions/character-count'
import { POST_BODY_PLAIN_MAX } from '@/lib/postFieldLimits'
import { charCounterClassName } from '@/lib/charCounterClassName'
import { PaywallBreak } from '@/lib/tiptap/PaywallBreak'
import { ArticleTableExtensions } from '@/lib/tiptap/ArticleTable'
import { ArticleImage } from '@/lib/tiptap/ArticleImage'
import { powInternalHref } from '@/lib/contentLinks'
import { checkOutboundUrl, OUTBOUND_REFUSED } from '@/lib/outboundLinks'
import { ARTICLE_IMAGE_MAX, ARTICLE_IMAGE_FEE_XEC } from '@/lib/articleImages'
import { uploadPicture, imageFilesFrom } from '@/components/feed/useComposerImages'
import EmojiPicker from '@/components/EmojiPicker'

const BODY_WARN_WITHIN = 10_000

const toolbarBtnBase =
  'rounded border px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide transition disabled:pointer-events-none disabled:opacity-40 md:px-2 md:text-xs'

// Light halves are paper tokens (accent-tint / ink-green / warm paper + hairline);
// dark: variants are untouched. See project_paper_light_mode memory.
const toolbarBtnOn =
  'border-[#12703c] bg-[#e7f0e7] text-[#0d5a2f] dark:border-emerald-400 dark:bg-emerald-900/40 dark:text-emerald-100'

const toolbarBtnOff =
  'border-[#e3dfd2] bg-[#fdfcf8] text-[#3a3d33] hover:bg-[#f1eee4] dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800'

function ToolbarButton({ active, disabled, onAction, title, children }) {
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      onMouseDown={(e) => {
        e.preventDefault()
        onAction()
      }}
      className={`${toolbarBtnBase} ${active ? toolbarBtnOn : toolbarBtnOff}`}
    >
      {children}
    </button>
  )
}

function ToolbarSeparator() {
  return (
    <span
      className="mx-0.5 hidden h-5 w-px self-center bg-[#e3dfd2] sm:inline-block dark:bg-zinc-700"
      aria-hidden
    />
  )
}

function readPlainCharCount(editor) {
  try {
    return editor.storage.characterCount?.characters() ?? 0
  } catch {
    return 0
  }
}

function countPictures(editor) {
  let n = 0
  editor.state.doc.descendants((node) => {
    if (node.type.name === 'articleImage') n += 1
  })
  return n
}

// Picture files to attach from a paste — but only a paste that is JUST
// pictures. Copying from Word, Pages or a spreadsheet puts a snapshot picture
// of the selection on the clipboard next to the text; the text is what the
// writer meant, so a paste with words in it is left to the editor.
function pastedPictureFiles(clipboardData) {
  if (!clipboardData) return []
  const text = clipboardData.getData?.('text/plain') ?? ''
  if (text.trim()) return []
  return imageFilesFrom(clipboardData)
}

// What may be a link in an article: a page here, or a web address that
// lib/outboundLinks accepts. The same rules run again on publish and on display.
const canLink = (url) => powInternalHref(url) != null || checkOutboundUrl(url).ok

function docHasPaywallBreak(node) {
  if (!node || typeof node !== 'object') return false
  if (node.type === 'paywallBreak') return true
  if (!Array.isArray(node.content)) return false
  return node.content.some((child) => docHasPaywallBreak(child))
}

// True when the table holding the cursor starts with a header row — drives the
// Header toggle's on/off look (toggleHeaderRow flips row 1 between th and td).
function tableHasHeaderRow(editor) {
  const { $from } = editor.state.selection
  for (let d = $from.depth; d > 0; d--) {
    const node = $from.node(d)
    if (node.type.name === 'table') {
      const firstRow = node.firstChild
      return !!firstRow && firstRow.childCount > 0 && firstRow.firstChild.type.name === 'tableHeader'
    }
  }
  return false
}

export default function RichTextEditor({
  content = '',
  onChange,
  id,
  ariaLabelledBy,
  className = '',
  maxPlainTextChars = POST_BODY_PLAIN_MAX,
}) {
  const [initialHtml] = useState(() => content ?? '')
  const [charCount, setCharCount] = useState(0)
  // Pictures being uploaded + safety-checked right now, and the last problem.
  const [picBusy, setPicBusy] = useState(0)
  const [picNotice, setPicNotice] = useState('')
  // The Link button's row: the address being typed, or null when closed.
  const [linkDraft, setLinkDraft] = useState(null)
  const [linkError, setLinkError] = useState('')
  const picBusyRef = useRef(0)
  const fileInputRef = useRef(null)
  const editorRef = useRef(null)
  // editorProps (paste/drop) are built before the editor exists — they reach
  // the latest addPictures through this ref.
  const addPicturesRef = useRef(() => {})

  const extensions = useMemo(
    () => [
      StarterKit.configure({
        heading: false,
        // Links obey the same policy the save/render layers enforce (canLink), so
        // one that would vanish on publish never appears here. Off-site addresses
        // autolink only when written in full (https://…). openOnClick is off so
        // clicking a link places the cursor rather than navigating away.
        link: {
          openOnClick: false,
          autolink: true,
          linkOnPaste: true,
          shouldAutoLink: canLink,
          isAllowedUri: canLink,
        },
      }),
      Heading.configure({ levels: [1, 2, 3] }),
      TextAlign.configure({
        types: ['heading', 'paragraph'],
      }),
      CharacterCount.configure({
        limit: maxPlainTextChars,
        mode: 'textSize',
      }),
      PaywallBreak,
      ArticleImage,
      ...ArticleTableExtensions,
    ],
    [maxPlainTextChars],
  )

  const editorProps = useMemo(
    () => ({
      attributes: {
        class:
          'tiptap ProseMirror min-h-[300px] px-3 py-2 text-sm text-[#1a1c17] outline-none focus:outline-none dark:text-zinc-50',
        role: 'textbox',
        'aria-multiline': 'true',
        ...(ariaLabelledBy ? { 'aria-labelledby': ariaLabelledBy } : {}),
        ...(id ? { id } : {}),
      },
      // A pasted picture (screenshot, "Copy image") is uploaded and placed at
      // the cursor, like one picked with the Picture button.
      handlePaste: (_view, event) => {
        const files = pastedPictureFiles(event.clipboardData)
        if (files.length === 0) return false
        event.preventDefault()
        addPicturesRef.current(files)
        return true
      },
      // Picture files dropped onto the page land where they were dropped.
      handleDrop: (view, event, _slice, moved) => {
        if (moved) return false
        const files = imageFilesFrom(event.dataTransfer)
        if (files.length === 0) return false
        event.preventDefault()
        const at = view.posAtCoords({ left: event.clientX, top: event.clientY })
        if (at) editorRef.current?.commands.setTextSelection(at.pos)
        addPicturesRef.current(files)
        return true
      },
    }),
    [ariaLabelledBy, id],
  )

  const editor = useEditor({
    immediatelyRender: false,
    shouldRerenderOnTransaction: true,
    extensions,
    content: initialHtml,
    editorProps,
    onUpdate: ({ editor: ed }) => {
      onChange?.(ed.getHTML())
      setCharCount(readPlainCharCount(ed))
    },
  })

  useEffect(() => {
    editorRef.current = editor
    if (!editor) return
    setCharCount(readPlainCharCount(editor))
  }, [editor])

  // Upload each picture (shrunk, cleaned and safety-checked by
  // /api/feed/images), then place it at the cursor — in the order picked, even
  // though they upload side by side. A refused or failed picture is skipped
  // with its reason shown.
  const addPictures = useCallback(async (fileList) => {
    const ed = editorRef.current
    if (!ed) return
    const files = Array.from(fileList ?? []).filter(
      (f) => f && f.size > 0 && String(f.type).startsWith('image/'),
    )
    if (files.length === 0) return
    setPicNotice('')
    const room = ARTICLE_IMAGE_MAX - countPictures(ed) - picBusyRef.current
    if (room <= 0 || files.length > room) {
      setPicNotice(`Up to ${ARTICLE_IMAGE_MAX} pictures per article.`)
    }
    const picked = files.slice(0, Math.max(0, room))
    if (picked.length === 0) return
    picBusyRef.current += picked.length
    setPicBusy(picBusyRef.current)
    const uploads = picked.map((file) => uploadPicture(file))
    for (const upload of uploads) {
      try {
        const hash = await upload
        const live = editorRef.current
        if (live && !live.isDestroyed) {
          live.chain().focus().insertContent({ type: 'articleImage', attrs: { hash } }).run()
        }
      } catch (err) {
        setPicNotice(err instanceof Error ? err.message : 'Could not add that picture.')
      } finally {
        picBusyRef.current -= 1
        setPicBusy(picBusyRef.current)
      }
    }
  }, [])

  useEffect(() => {
    addPicturesRef.current = addPictures
  }, [addPictures])

  function openLink() {
    setLinkError('')
    setLinkDraft((cur) => (cur == null ? (editor.getAttributes('link').href ?? '') : null))
  }

  function applyLink() {
    const typed = linkDraft.trim()
    const url = /^(?:https?:\/\/|\/)/i.test(typed) ? typed : `https://${typed}`
    if (powInternalHref(url) == null) {
      const res = checkOutboundUrl(url)
      if (!res.ok) {
        setLinkError(OUTBOUND_REFUSED[res.reason])
        return
      }
    }
    const chain = editor.chain().focus()
    if (editor.state.selection.empty && !editor.isActive('link')) {
      // Nothing selected: the address itself becomes the linked words.
      const mark = { type: 'link', attrs: { href: url } }
      chain.insertContent([{ type: 'text', text: url, marks: [mark] }, { type: 'text', text: ' ' }]).run()
    } else {
      chain.extendMarkRange('link').setLink({ href: url }).run()
    }
    setLinkDraft(null)
  }

  const maxLabel = maxPlainTextChars.toLocaleString('en-US')
  const countLabel = charCount.toLocaleString('en-US')
  const counterClass = charCounterClassName(charCount, maxPlainTextChars, BODY_WARN_WITHIN)
  const hasPaywallBreak = editor ? docHasPaywallBreak(editor.getJSON()) : false
  const inTable = editor ? editor.isActive('table') : false
  const pictureCount = editor ? countPictures(editor) : 0
  const picturesFull = pictureCount + picBusy >= ARTICLE_IMAGE_MAX

  if (!editor) {
    return (
      <div className={className}>
        <div
          className={`overflow-hidden rounded-lg border border-[#e3dfd2] bg-[#fdfcf8] dark:border-zinc-600 dark:bg-zinc-950`}
        >
          <div className="h-10 animate-pulse border-b border-[#e3dfd2] bg-[#f1eee4] dark:border-zinc-700 dark:bg-zinc-900" />
          <div className="min-h-[240px] bg-[#f1eee4]/80 dark:bg-zinc-900/50" />
        </div>
        <p className={`mt-1 text-right text-xs tabular-nums ${counterClass}`}>
          {Number(0).toLocaleString('en-US')}/{maxLabel}
        </p>
      </div>
    )
  }

  return (
    <div className={className}>
      {/* No overflow-hidden here: it would cut off the emoji picker. */}
      <div
        className={`rich-text-editor flex h-80 flex-col rounded-lg border border-[#e3dfd2] bg-[#fdfcf8] md:h-[480px] dark:border-zinc-600 dark:bg-zinc-950`}
      >
        <div
          className="z-20 flex flex-wrap items-center gap-1 rounded-t-[7px] border-b border-[#e3dfd2] bg-[#fdfcf8] px-2 py-1.5 dark:border-zinc-700 dark:bg-zinc-900"
          role="toolbar"
          aria-label="Formatting"
        >
          <ToolbarButton
            title="Bold"
            active={editor.isActive('bold')}
            onAction={() => editor.chain().focus().toggleBold().run()}
          >
            B
          </ToolbarButton>
          <ToolbarButton
            title="Italic"
            active={editor.isActive('italic')}
            onAction={() => editor.chain().focus().toggleItalic().run()}
          >
            I
          </ToolbarButton>
          <ToolbarButton
            title="Underline"
            active={editor.isActive('underline')}
            onAction={() => editor.chain().focus().toggleUnderline().run()}
          >
            U
          </ToolbarButton>
          <ToolbarButton
            title="Link: select some words, then add the address"
            active={linkDraft != null || editor.isActive('link')}
            onAction={openLink}
          >
            Link
          </ToolbarButton>
          <ToolbarSeparator />
          <ToolbarButton
            title="Heading 1"
            active={editor.isActive('heading', { level: 1 })}
            onAction={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
          >
            H1
          </ToolbarButton>
          <ToolbarButton
            title="Heading 2"
            active={editor.isActive('heading', { level: 2 })}
            onAction={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
          >
            H2
          </ToolbarButton>
          <ToolbarButton
            title="Heading 3"
            active={editor.isActive('heading', { level: 3 })}
            onAction={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
          >
            H3
          </ToolbarButton>
          <ToolbarSeparator />
          <ToolbarButton
            title="Bullet list"
            active={editor.isActive('bulletList')}
            onAction={() => editor.chain().focus().toggleBulletList().run()}
          >
            •
          </ToolbarButton>
          <ToolbarButton
            title="Numbered list"
            active={editor.isActive('orderedList')}
            onAction={() => editor.chain().focus().toggleOrderedList().run()}
          >
            1.
          </ToolbarButton>
          <ToolbarButton
            title="Blockquote"
            active={editor.isActive('blockquote')}
            onAction={() => editor.chain().focus().toggleBlockquote().run()}
          >
            “
          </ToolbarButton>
          <ToolbarSeparator />
          <ToolbarButton
            title={inTable ? 'Already in a table' : 'Insert table'}
            disabled={inTable}
            onAction={() =>
              editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()
            }
          >
            ▦ Table
          </ToolbarButton>
          <ToolbarSeparator />
          <ToolbarButton
            title={
              picturesFull
                ? `Up to ${ARTICLE_IMAGE_MAX} pictures per article`
                : inTable
                  ? 'Move the cursor out of the table to add a picture'
                  : `Add pictures (or paste / drop them in). ${ARTICLE_IMAGE_FEE_XEC.toLocaleString('en-US')} XEC each, paid when you publish`
            }
            disabled={picturesFull || inTable}
            onAction={() => fileInputRef.current?.click()}
          >
            {picBusy > 0 ? 'Checking…' : '🖼 Picture'}
          </ToolbarButton>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            multiple
            hidden
            onChange={(e) => {
              void addPictures(e.target.files)
              // Let the same file be picked again later.
              e.target.value = ''
            }}
          />
          <ToolbarSeparator />
          <ToolbarButton
            title={
              hasPaywallBreak
                ? 'Paywall marker already exists'
                : inTable
                  ? 'Move the cursor out of the table to place the paywall'
                  : 'Insert paywall marker'
            }
            disabled={hasPaywallBreak || inTable}
            onAction={() =>
              editor
                .chain()
                .focus()
                .insertContent({ type: 'paywallBreak' })
                .run()
            }
          >
            🔒 Paywall
          </ToolbarButton>
          <ToolbarSeparator />
          <ToolbarButton
            title="Align left"
            active={editor.isActive({ textAlign: 'left' })}
            onAction={() => editor.chain().focus().setTextAlign('left').run()}
          >
            L
          </ToolbarButton>
          <ToolbarButton
            title="Align center"
            active={editor.isActive({ textAlign: 'center' })}
            onAction={() => editor.chain().focus().setTextAlign('center').run()}
          >
            C
          </ToolbarButton>
          <ToolbarButton
            title="Align right"
            active={editor.isActive({ textAlign: 'right' })}
            onAction={() => editor.chain().focus().setTextAlign('right').run()}
          >
            R
          </ToolbarButton>
          <ToolbarSeparator />
          <EmojiPicker
            direction="down"
            onPick={(emoji) => editor.chain().focus().insertContent(emoji).run()}
          />
        </div>
        {linkDraft != null ? (
          <div
            className="z-10 flex flex-wrap items-center gap-1.5 border-b border-[#e3dfd2] bg-[#f6f4ec] px-2 py-1.5 dark:border-zinc-700 dark:bg-zinc-900/60"
            role="group"
            aria-label="Link"
          >
            <input
              type="text"
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              autoFocus
              aria-label="Link address"
              aria-invalid={linkError ? true : undefined}
              placeholder="https://"
              value={linkDraft}
              onChange={(e) => {
                setLinkDraft(e.target.value)
                setLinkError('')
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault() // don't submit the article
                  applyLink()
                } else if (e.key === 'Escape') {
                  setLinkDraft(null)
                  editor.commands.focus()
                }
              }}
              className="min-w-0 flex-1 rounded border border-[#e3dfd2] bg-[#fdfcf8] px-2 py-1 text-base text-[#1a1c17] md:text-sm dark:border-zinc-600 dark:bg-zinc-950 dark:text-zinc-50"
            />
            <ToolbarButton title="Add this link" onAction={applyLink}>
              {editor.isActive('link') ? 'Save' : 'Add'}
            </ToolbarButton>
            {editor.isActive('link') ? (
              <ToolbarButton
                title="Remove the link, keep the words"
                onAction={() => {
                  editor.chain().focus().extendMarkRange('link').unsetLink().run()
                  setLinkDraft(null)
                }}
              >
                Remove
              </ToolbarButton>
            ) : null}
            {linkError ? (
              <p className="w-full text-xs text-red-700 dark:text-red-400" role="alert">
                {linkError}
              </p>
            ) : null}
          </div>
        ) : null}
        {inTable ? (
          <div
            className="z-10 flex flex-wrap items-center gap-1 border-b border-[#e3dfd2] bg-[#f6f4ec] px-2 py-1.5 dark:border-zinc-700 dark:bg-zinc-900/60"
            role="toolbar"
            aria-label="Table"
          >
            <ToolbarButton
              title="Add a row below"
              disabled={!editor.can().addRowAfter()}
              onAction={() => editor.chain().focus().addRowAfter().run()}
            >
              + Row
            </ToolbarButton>
            <ToolbarButton
              title="Add a column to the right"
              disabled={!editor.can().addColumnAfter()}
              onAction={() => editor.chain().focus().addColumnAfter().run()}
            >
              + Col
            </ToolbarButton>
            <ToolbarButton
              title="Delete this row"
              disabled={!editor.can().deleteRow()}
              onAction={() => editor.chain().focus().deleteRow().run()}
            >
              − Row
            </ToolbarButton>
            <ToolbarButton
              title="Delete this column"
              disabled={!editor.can().deleteColumn()}
              onAction={() => editor.chain().focus().deleteColumn().run()}
            >
              − Col
            </ToolbarButton>
            <ToolbarSeparator />
            <ToolbarButton
              title="Make the first row a header row"
              active={tableHasHeaderRow(editor)}
              onAction={() => editor.chain().focus().toggleHeaderRow().run()}
            >
              Header
            </ToolbarButton>
            <ToolbarSeparator />
            <ToolbarButton
              title="Delete the whole table"
              onAction={() => editor.chain().focus().deleteTable().run()}
            >
              Delete table
            </ToolbarButton>
          </div>
        ) : null}
        <div
          className="rte-scroll touch-pan-y flex-1 overflow-y-auto"
          style={{ WebkitOverflowScrolling: 'touch' }}
        >
          <EditorContent editor={editor} />
        </div>
      </div>
      <div className="mt-1 flex items-start justify-between gap-3 text-xs">
        <p className="rte-picnote text-[#5e6155] dark:text-zinc-400" role={picNotice ? 'alert' : undefined}>
          {picNotice ? (
            <span className="text-red-700 dark:text-red-400">{picNotice}</span>
          ) : pictureCount > 0 ? (
            `${pictureCount} ${pictureCount === 1 ? 'picture' : 'pictures'} · ${ARTICLE_IMAGE_FEE_XEC.toLocaleString('en-US')} XEC each, paid once when you publish`
          ) : null}
        </p>
        <p className={`shrink-0 text-right tabular-nums ${counterClass}`}>
          {countLabel}/{maxLabel}
        </p>
      </div>
    </div>
  )
}
