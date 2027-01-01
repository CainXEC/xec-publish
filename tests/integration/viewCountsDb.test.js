// =============================================================================
//  sql/view_counts.sql against a scratch Postgres (same setup as searchDb.test.js;
//  skips when no local Postgres >= 15 is installed).
// =============================================================================

import { beforeAll, afterAll, describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { findPgBinDir } from '../helpers/findPgBinDir'

const REPO_ROOT = process.cwd()
const MIN_SCHEMA = path.join(REPO_ROOT, 'tests/sql/search-min-schema.sql')
const MIGRATION = path.join(REPO_ROOT, 'sql/view_counts.sql')
const DB = 'pow_views_test'
const PG_BIN = findPgBinDir()
const enabled = Boolean(PG_BIN)

const ME = '00000000-0000-4000-8000-0000000000c1'
const READER = '00000000-0000-4000-8000-0000000000c2'
const AUTHOR = '00000000-0000-4000-8000-0000000000a1'
const ART = '00000000-0000-4000-8000-00000000000a'
const DRAFT = '00000000-0000-4000-8000-00000000000b'
const [NEW, OLD, GONE] = ['a', 'b', 'c'].map((c) => c.repeat(64))

describe.skipIf(!enabled)('sql/view_counts.sql (hermetic scratch Postgres)', () => {
  let tmpDir
  let dataDir
  let sockDir
  let port
  const psqlBin = PG_BIN ? path.join(PG_BIN, 'psql') : null

  // Without a valid locale in the environment, macOS locale APIs spawn a
  // thread inside the postmaster and it aborts with "postmaster became
  // multithreaded during startup". Pin the C locale for every Postgres call.
  const pgEnv = { ...process.env, LC_ALL: 'C', LANG: 'C' }
  const run = (bin, args) =>
    execFileSync(path.join(PG_BIN, bin), args, { stdio: 'pipe', env: pgEnv, encoding: 'utf8' })

  const baseArgs = () => [
    '-h', sockDir,
    '-p', String(port),
    '-U', 'postgres',
    '-X',
    '-v', 'ON_ERROR_STOP=1',
  ]

  /** Run a SQL string (or apply a file with {file}) against the test DB. */
  function sql(command, { db = DB, file = false } = {}) {
    const args = [...baseArgs(), '-d', db, '-A', '-t', file ? '-f' : '-c', command]
    return execFileSync(psqlBin, args, { encoding: 'utf8', env: pgEnv })
  }

  /** Run a SELECT and get its rows back as parsed JSON objects. */
  function rows(select) {
    const out = sql(`SELECT coalesce(json_agg(row_to_json(t)), '[]'::json) FROM (${select}) t;`)
    return JSON.parse(out.trim() || '[]')
  }

  const lit = (s) => (s == null ? 'NULL' : `'${String(s).replace(/'/g, "''")}'`)

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pow-views-pg-'))
    dataDir = path.join(tmpDir, 'data')
    port = 20000 + ((process.pid + 7) % 20000)
    // Unix socket paths are capped at ~103 bytes; if the tmpdir is too deep,
    // put just the socket in /tmp (short and world-writable) instead.
    sockDir =
      Buffer.byteLength(path.join(tmpDir, `.s.PGSQL.${port}`)) <= 100
        ? tmpDir
        : fs.mkdtempSync('/tmp/pow-pg-')

    run('initdb', ['-D', dataDir, '-U', 'postgres', '-A', 'trust', '--no-sync', '--encoding=UTF8', '--no-locale'])
    run('pg_ctl', ['-D', dataDir, '-l', path.join(tmpDir, 'pg.log'), '-w', 'start',
      '-o', `-p ${port} -k ${sockDir} -c listen_addresses=`])

    sql(`CREATE DATABASE ${DB};`, { db: 'postgres' })
    // Supabase's built-in roles, which the migration names.
    sql('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;')
    sql(MIN_SCHEMA, { file: true })
    // Apply the real migration TWICE: the repo convention is that sql/ files
    // are safe to re-run against a live schema, so re-application is part of
    // what we assert.
    sql(MIGRATION, { file: true })
    sql(MIGRATION, { file: true })

    sql(`
      INSERT INTO public.accounts (id, author_id) VALUES ('${ME}', '${AUTHOR}'), ('${READER}', NULL);
      INSERT INTO public.feed_posts (txid, content, author_account_id, created_at, deleted_at) VALUES
        ('${NEW}', 'new', '${ME}', now() + interval '1 second', NULL),
        ('${OLD}', 'old', '${ME}', now() - interval '9 days', NULL),
        ('${GONE}', 'gone', '${ME}', now() + interval '1 second', now());
      INSERT INTO public.posts (id, author_id, published, published_at) VALUES
        ('${ART}', '${AUTHOR}', true, now() + interval '1 second'),
        ('${DRAFT}', '${AUTHOR}', false, NULL);
    `)
  }, 60_000)

  afterAll(() => {
    try {
      run('pg_ctl', ['-D', dataDir, '-m', 'immediate', 'stop'])
    } catch {
      /* already down */
    }
    for (const dir of new Set([tmpDir, sockDir])) {
      try {
        if (dir) fs.rmSync(dir, { recursive: true, force: true })
      } catch {
        /* tmp cleanup is best-effort */
      }
    }
  })

  const view = (reader, { account = null, posts = [], articles = [] } = {}) =>
    sql(`SELECT public.record_views(${lit(reader)}, ${lit(account)}, ${arr(posts)}::text[], ${arr(articles)}::uuid[])`)
  const arr = (list) => `ARRAY[${list.map(lit).join(',')}]`
  const count = (id) => Number(sql(`SELECT coalesce((SELECT views FROM public.view_counts WHERE item_id = '${id}'), 0)`))
  const pub = () =>
    rows(`SELECT item_id, views FROM public.get_public_view_counts(${arr([NEW, OLD, GONE])}, ${arr([ART, DRAFT])}::uuid[])`)
  const own = (account) =>
    rows(`SELECT item_id, views FROM public.get_own_view_counts('${account}', ${arr([NEW, OLD])}, ${arr([ART])}::uuid[])`)

  it('counts a reader once a day per item', () => {
    view('r1', { posts: [NEW], articles: [ART] })
    view('r1', { posts: [NEW], articles: [ART] })
    view('r2', { posts: [NEW] })
    expect(count(NEW)).toBe(2)
    expect(count(ART)).toBe(1)
    sql(`UPDATE public.view_seen SET day = day - 1 WHERE reader = 'r1'`)
    view('r1', { posts: [NEW] })
    expect(count(NEW)).toBe(3)
  })

  it('ignores the author, deleted posts, drafts and unknown ids', () => {
    const before = [count(NEW), count(ART)]
    view('author', { account: ME, posts: [NEW], articles: [ART] })
    view('r9', { posts: [GONE, 'f'.repeat(64)], articles: [DRAFT, READER] })
    expect([count(NEW), count(ART)]).toEqual(before)
    expect(count(GONE) + count(DRAFT) + count('f'.repeat(64)) + count(READER)).toBe(0)
    view('reader', { account: READER, posts: [NEW] })
    expect(count(NEW)).toBe(before[0] + 1)
  })

  it('shows everyone a count from 10 up, on new work only', () => {
    sql(`INSERT INTO public.view_counts VALUES ('post', '${OLD}', 500)`)
    sql(`UPDATE public.view_counts SET views = 9 WHERE item_id IN ('${NEW}', '${ART}')`)
    expect(pub()).toEqual([])
    sql(`UPDATE public.view_counts SET views = 10 WHERE item_id IN ('${NEW}', '${ART}')`)
    expect(pub().map((r) => r.item_id).sort()).toEqual([ART, NEW].sort())
  })

  it('shows an author every count on their own work, and nobody else', () => {
    expect(own(ME)).toHaveLength(3)
    expect(own(READER)).toEqual([])
  })

  it('deletes reader codes after two days', () => {
    sql(`INSERT INTO public.view_seen VALUES ((now() at time zone 'utc')::date - 2, 'post', 'x', 'old'),
      ((now() at time zone 'utc')::date - 1, 'post', 'x', 'yesterday')`)
    view('r3', { posts: [NEW] })
    expect(rows(`SELECT reader FROM public.view_seen WHERE item_id = 'x'`)).toEqual([{ reader: 'yesterday' }])
  })

  it('is closed to the browser roles', () => {
    for (const q of [
      'SELECT * FROM public.view_counts',
      'SELECT * FROM public.view_seen',
      `SELECT * FROM public.get_public_view_counts('{}', '{}')`,
      `SELECT public.record_views('x', NULL, '{}', '{}')`,
    ]) expect(() => sql(`SET ROLE anon; ${q}`)).toThrow(/permission denied/)
    expect(() => sql(`SET ROLE service_role; SELECT public.record_views('x', NULL, '{}', '{}')`)).not.toThrow()
  })
})
