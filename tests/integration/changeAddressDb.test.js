// Runs the REAL sql/change_primary_address.sql against a scratch Postgres (same
// setup as searchDb.test.js; skipped when no Postgres >= 15 is installed).
// The point: after an address change NOTHING may still pay the old wallet — it
// may have been stolen, which is why the owner is moving.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { findPgBinDir } from '../helpers/findPgBinDir'

const PG_BIN = findPgBinDir()
const MIGRATION = path.join(process.cwd(), 'sql/change_primary_address.sql')
const ME = '00000000-0000-4000-8000-000000000001'
const OTHER = '00000000-0000-4000-8000-000000000002'
const MOVED = '00000000-0000-4000-8000-000000000003' // changed address before v4

describe.skipIf(!PG_BIN)('sql/change_primary_address.sql (scratch Postgres)', () => {
  let dir
  const port = 40000 + (process.pid % 20000)
  const env = { ...process.env, LC_ALL: 'C', LANG: 'C' }
  const run = (bin, args) => execFileSync(path.join(PG_BIN, bin), args, { stdio: 'pipe', env, encoding: 'utf8' })
  const sql = (command, flag = '-c') =>
    run('psql', ['-h', dir, '-p', String(port), '-U', 'postgres', '-d', 'postgres', '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', flag, command]).trim()
  const commentsOf = (id) => sql(`select coalesce(payout_address, 'none') from comments where author_account_id = '${id}' order by id`).split('\n')

  beforeAll(() => {
    dir = fs.mkdtempSync('/tmp/pow-addr-pg-') // short: socket paths are capped at ~103 bytes
    run('initdb', ['-D', `${dir}/data`, '-U', 'postgres', '-A', 'trust', '--no-sync', '--encoding=UTF8', '--no-locale'])
    run('pg_ctl', ['-D', `${dir}/data`, '-l', `${dir}/log`, '-w', 'start', '-o', `-p ${port} -k ${dir} -c listen_addresses=`])
    sql(`
      create role anon; create role authenticated; create role service_role;
      create table authors (id uuid primary key, xec_address text);
      create table accounts (id uuid primary key, author_id uuid, active_handle_token_id text, display_handle text, display_handle_checked_at timestamptz, updated_at timestamptz);
      create table account_addresses (account_id uuid, address text, is_primary boolean, verified_at timestamptz, kind text not null default 'wallet');
      create table pocket_wallets (account_id uuid, address text);
      create table posts (id serial, author_id uuid);
      create table feed_posts (id serial, author_account_id uuid, payout_address text);
      create table feed_events (id serial, actor_account_id uuid);
      create table feed_follows (follower_account_id uuid, followee_account_id uuid);
      create table comments (id serial, author_account_id uuid, payout_address text);
      insert into authors values ('${ME}', 'ecash:qold'), ('${OTHER}', 'ecash:qother'), ('${MOVED}', 'ecash:qmovednew');
      insert into accounts (id, author_id) values ('${ME}', '${ME}'), ('${OTHER}', '${OTHER}'), ('${MOVED}', '${MOVED}');
      insert into account_addresses (account_id, address, is_primary) values
        ('${ME}', 'ecash:qold', true), ('${OTHER}', 'qother', true),
        ('${MOVED}', 'ecash:qmovedold', false), ('${MOVED}', 'ecash:qmovednew', true);
      insert into feed_posts (author_account_id, payout_address) values ('${ME}', 'ecash:qold'), ('${OTHER}', 'ecash:qother');
      insert into comments (author_account_id, payout_address) values
        ('${ME}', 'ecash:qold'), ('${ME}', null), ('${OTHER}', 'ecash:qother'), ('${MOVED}', 'ecash:qmovedold');
    `)
    sql(MIGRATION, '-f')
    sql(MIGRATION, '-f') // sql/ files must be safe to re-run
  })
  afterAll(() => {
    if (!dir) return
    try { run('pg_ctl', ['-D', `${dir}/data`, '-m', 'immediate', 'stop']) } catch { /* never started */ }
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('repairs comments of accounts that moved earlier, and only those', () => {
    expect(commentsOf(MOVED)).toEqual(['ecash:qmovednew'])
    expect(commentsOf(OTHER)).toEqual(['ecash:qother'])
    expect(commentsOf(ME)).toEqual(['ecash:qold', 'none'])
  })

  it('moves every payout to the new wallet and leaves other people alone', () => {
    const r = JSON.parse(sql(`select change_primary_address('${ME}', 'ecash:qnew')`))
    expect(r).toMatchObject({ old_primary: 'ecash:qold', new_primary: 'ecash:qnew' })
    expect(sql(`select xec_address from authors where id = '${ME}'`)).toBe('ecash:qnew')
    expect(sql(`select payout_address from feed_posts where author_account_id = '${ME}'`)).toBe('ecash:qnew')
    expect(commentsOf(ME)).toEqual(['ecash:qnew', 'none'])
    expect(commentsOf(OTHER)).toEqual(['ecash:qother'])
    expect(sql(`select address from account_addresses where account_id = '${ME}' and is_primary`)).toBe('ecash:qnew')
  })

  it('sql/retired_addresses.sql retires stolen wallets, never a main one', () => {
    sql(`insert into account_addresses (account_id, address, is_primary) values
           ('${OTHER}', 'ecash:qp54xhk40f3fewpkp80pa9v28jr6940fmv38nxlahf', false), -- bare or prefixed, both match
           ('${OTHER}', 'qzwkp4jrg5xh5ml25pcp435mn6uslncqeusfpupf4e', false),
           ('${MOVED}', 'ecash:qzxr8qtmaycth603fqhg780cymu0sm0ysuj05ephls', true);
         insert into pocket_wallets values ('${OTHER}', 'ecash:qzdsqjupncd7g6apeeggx2palxr5pzqj9ct4ddr2tq'), ('${ME}', 'ecash:qmypocket')`)
    const file = path.join(process.cwd(), 'sql/retired_addresses.sql')
    sql(file, '-f')
    const first = sql(`select string_agg(address || retired_at, ',' order by address) from account_addresses where retired_at is not null`)
    sql(file, '-f')
    expect(sql(`select string_agg(address || retired_at, ',' order by address) from account_addresses where retired_at is not null`)).toBe(first)
    expect(sql(`select address, kind from account_addresses where retired_at is not null order by address`).split('\n')).toEqual([
      'ecash:qp54xhk40f3fewpkp80pa9v28jr6940fmv38nxlahf|pocket',
      'qzwkp4jrg5xh5ml25pcp435mn6uslncqeusfpupf4e|pocket',
    ])
    expect(sql(`select kind from account_addresses where address = 'ecash:qzxr8qtmaycth603fqhg780cymu0sm0ysuj05ephls'`)).toBe('wallet')
    expect(sql(`select address from pocket_wallets`)).toBe('ecash:qmypocket')
  })

  it('a wallet marked spend-only can never become the main address again', () => {
    sql(`update account_addresses set kind = 'pocket' where address = 'ecash:qold'`)
    expect(() => sql(`select change_primary_address('${ME}', 'ecash:qold')`)).toThrow(/pocket_address/)
  })
})
