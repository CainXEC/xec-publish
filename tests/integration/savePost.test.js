import { beforeEach, describe, expect, it, vi } from 'vitest'

// Regression tests for the publish-clobber race: a new-mode autosave that
// lands AFTER the publish write must not carry `published` at all, or it
// silently unpublishes the just-published post (the telltale row state was
// published=false with published_at still set). `published` is written ONLY on
// an intentional state change: explicit publish, the edit-mode checkbox, or a
// fresh draft insert.
const db = vi.hoisted(() => {
  const updateEqAuthor = vi.fn(async () => ({ data: { id: 'post-1' }, error: null }))
  const maybeSingleUpdated = vi.fn(async () => ({ data: { id: 'post-1' }, error: null }))
  const state = {
    lastUpdatePayload: null,
    lastInsertPayload: null,
    existingRow: { id: 'post-1', author_id: 'author-1', publish_paid: true, published_at: null },
  }
  const from = vi.fn(() => ({
    // update path: .update(payload).eq('id').eq('author_id').select('id').maybeSingle()
    update: vi.fn((payload) => {
      state.lastUpdatePayload = payload
      return {
        eq: vi.fn(() => ({
          eq: vi.fn(() => ({
            select: vi.fn(() => ({ maybeSingle: maybeSingleUpdated })),
          })),
        })),
      }
    }),
    // insert path: .insert(payload).select('id').single()
    insert: vi.fn((payload) => {
      state.lastInsertPayload = payload
      return {
        select: vi.fn(() => ({
          single: vi.fn(async () => ({ data: { id: 'post-new' }, error: null })),
        })),
      }
    }),
    // publish-gate lookup: .select(...).eq('id').maybeSingle()
    select: vi.fn(() => ({
      eq: vi.fn(() => ({
        maybeSingle: vi.fn(async () => ({ data: state.existingRow, error: null })),
      })),
    })),
  }))
  return { from, state, updateEqAuthor }
})

// Action reads its client from lib/db (adminDb) — the single server entry point.
vi.mock('@/lib/db', () => ({
  adminDb: vi.fn(() => ({ from: db.from })),
}))

const getAuthedAccount = vi.fn(async () => ({ authorId: 'author-1', accountId: 'acct-1' }))
const unpaidAudio = vi.hoisted(() => vi.fn(async () => null))
vi.mock('@/lib/articleAudio', () => ({ unpaidAudio }))

vi.mock('@/lib/authHelpers', () => ({ getAuthedAccount }))

const BODY = '<p>hello world, a meaningful body</p>'

describe('savePost published semantics', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    db.state.lastUpdatePayload = null
    db.state.lastInsertPayload = null
    db.state.existingRow = { id: 'post-1', author_id: 'author-1', publish_paid: true, published_at: null }
  })

  it('new-mode UPDATE (autosave) omits `published` entirely — cannot unpublish', async () => {
    const { savePost } = await import('@/app/dashboard/savePost')
    const res = await savePost({
      forceId: 'post-1',
      nextPublished: false,
      isEditMode: false,
      published: true, // checkbox state is irrelevant outside edit mode
      title: 'T',
      body: BODY,
      priceXec: 100,
    })
    expect(res.ok).toBe(true)
    expect(db.state.lastUpdatePayload).not.toBeNull()
    expect('published' in db.state.lastUpdatePayload).toBe(false)
  })

  it('explicit publish writes published:true and stamps published_at once', async () => {
    const { savePost } = await import('@/app/dashboard/savePost')
    const res = await savePost({
      forceId: 'post-1',
      nextPublished: true,
      isEditMode: false,
      title: 'T',
      body: BODY,
      priceXec: 100,
    })
    expect(res.ok).toBe(true)
    expect(db.state.lastUpdatePayload.published).toBe(true)
    expect(typeof db.state.lastUpdatePayload.published_at).toBe('string')
  })

  it('publish is still gated on publish_paid', async () => {
    db.state.existingRow.publish_paid = false
    const { savePost } = await import('@/app/dashboard/savePost')
    const res = await savePost({
      forceId: 'post-1',
      nextPublished: true,
      isEditMode: false,
      title: 'T',
      body: BODY,
      priceXec: 100,
    })
    expect(res.ok).toBe(false)
    expect(res.needsPayment).toBe(true)
  })

  it('publish is gated on paying for the recording', async () => {
    unpaidAudio.mockResolvedValueOnce({ id: 'rec-1', paid: false })
    const { savePost } = await import('@/app/dashboard/savePost')
    const res = await savePost({ forceId: 'post-1', nextPublished: true, title: 'T', body: BODY, priceXec: 100 })
    expect(res).toMatchObject({ ok: false, needsPayment: true })
    expect(db.state.lastUpdatePayload).toBeNull()
  })

  it('edit-mode save carries the explicit checkbox state (unpublish stays possible)', async () => {
    const { savePost } = await import('@/app/dashboard/savePost')
    await savePost({
      forceId: 'post-1',
      nextPublished: false,
      isEditMode: true,
      published: false,
      title: 'T',
      body: BODY,
      priceXec: 100,
    })
    expect(db.state.lastUpdatePayload.published).toBe(false)
  })

  it('action result does not echo storedBody (autosave response stays small)', async () => {
    const { savePost } = await import('@/app/dashboard/savePost')
    const res = await savePost({ title: 'T', body: BODY, priceXec: 100 })
    expect(res.ok).toBe(true)
    expect('storedBody' in res).toBe(false)
  })

  it('fresh draft INSERT defaults published:false', async () => {
    const { savePost } = await import('@/app/dashboard/savePost')
    const res = await savePost({
      nextPublished: false,
      isEditMode: false,
      title: 'T',
      body: BODY,
      priceXec: 100,
    })
    expect(res.ok).toBe(true)
    expect(db.state.lastInsertPayload.published).toBe(false)
  })
})

describe('savePost — pictures in articles', () => {
  const A = 'a'.repeat(64)
  const B = 'b'.repeat(64)
  const slot = (h) => `<div class="pimg-slot" data-image="${h}"></div>`

  beforeEach(() => {
    vi.clearAllMocks()
    db.state.lastUpdatePayload = null
    db.state.existingRow = {
      id: 'post-1',
      author_id: 'author-1',
      publish_paid: true,
      published_at: '2026-12-01T00:00:00Z',
      paid_images: [A],
    }
  })

  it('stores each picture as one canonical placeholder', async () => {
    const { savePost } = await import('@/app/dashboard/savePost')
    await savePost({
      forceId: 'post-1',
      title: 'T',
      body: `${BODY}<div data-image="${A}" class="pimg-slot">junk</div><img src="https://evil.example/x.png">`,
      priceXec: 100,
    })
    expect(db.state.lastUpdatePayload.body).toBe(`${BODY}${slot(A)}`)
  })

  it('a publish/update with every picture paid for goes through', async () => {
    const { savePost } = await import('@/app/dashboard/savePost')
    const res = await savePost({
      forceId: 'post-1',
      nextPublished: true,
      isEditMode: true,
      published: true,
      title: 'T',
      body: `${BODY}${slot(A)}`,
      priceXec: 100,
    })
    expect(res.ok).toBe(true)
  })

  it('a picture added after paying holds the publish until it is paid for', async () => {
    const { savePost } = await import('@/app/dashboard/savePost')
    const res = await savePost({
      forceId: 'post-1',
      nextPublished: true,
      isEditMode: true,
      published: true,
      title: 'T',
      body: `${BODY}${slot(A)}${slot(B)}`,
      priceXec: 100,
    })
    expect(res.ok).toBe(false)
    expect(res.needsPayment).toBe(true)
    expect(res.unpaidPictures).toBe(1)
  })

  it('the same picture placed twice needs a second payment', async () => {
    const { savePost } = await import('@/app/dashboard/savePost')
    const res = await savePost({
      forceId: 'post-1',
      nextPublished: true,
      isEditMode: true,
      published: true,
      title: 'T',
      body: `${BODY}${slot(A)}${slot(A)}`,
      priceXec: 100,
    })
    expect(res.needsPayment).toBe(true)
    expect(res.unpaidPictures).toBe(1)
  })

  it('refuses more than 20 pictures', async () => {
    const { savePost } = await import('@/app/dashboard/savePost')
    const res = await savePost({
      forceId: 'post-1',
      title: 'T',
      body: BODY + Array.from({ length: 21 }, () => slot(A)).join(''),
      priceXec: 100,
    })
    expect(res.ok).toBe(false)
    expect(res.error).toMatch(/20 pictures/)
    expect(db.state.lastUpdatePayload).toBeNull()
  })

  it('saves a real topic, and leaves it alone when none (or a made-up one) is sent', async () => {
    const { savePost } = await import('@/app/dashboard/savePost')
    const save = (topic) => savePost({ forceId: 'post-1', title: 'T', body: BODY, priceXec: 100, topic })
    await save('stories')
    expect(db.state.lastUpdatePayload.topic).toBe('stories')
    for (const topic of [undefined, '', 'all', 'you', 'nonsense']) {
      expect((await save(topic)).ok).toBe(true)
      expect('topic' in db.state.lastUpdatePayload).toBe(false)
    }
  })
})
