import { execFileSync, execSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

// ---------------------------------------------------------------------------
//  Locate a Postgres >= 15 (regexp_instr requires 15+; Supabase is 15+ too).
// ---------------------------------------------------------------------------
export function findPgBinDir() {
  const candidates = []
  if (process.env.PG_TEST_BIN_DIR) candidates.push(process.env.PG_TEST_BIN_DIR)
  try {
    const found = execSync('command -v initdb', { encoding: 'utf8', shell: '/bin/sh' }).trim()
    if (found) candidates.push(path.dirname(found))
  } catch {
    /* not on PATH */
  }
  for (const root of ['/opt/homebrew/opt', '/usr/local/opt']) {
    let entries = []
    try {
      entries = fs.readdirSync(root).filter((n) => n.startsWith('postgresql'))
    } catch {
      continue
    }
    entries.sort().reverse() // highest version first
    for (const name of entries) candidates.push(path.join(root, name, 'bin'))
  }
  try {
    const versions = '/Applications/Postgres.app/Contents/Versions'
    for (const v of fs.readdirSync(versions).sort().reverse()) {
      candidates.push(path.join(versions, v, 'bin'))
    }
  } catch {
    /* no Postgres.app */
  }

  for (const dir of candidates) {
    const hasAll = ['initdb', 'pg_ctl', 'psql'].every((b) => fs.existsSync(path.join(dir, b)))
    if (!hasAll) continue
    try {
      // e.g. "initdb (PostgreSQL) 16.13 (Homebrew)" — take the first number
      // after the product name; suffixes like "(Homebrew)" may follow.
      const out = execFileSync(path.join(dir, 'initdb'), ['--version'], { encoding: 'utf8' })
      const major = parseInt(/\(PostgreSQL\)\s+(\d+)/.exec(out)?.[1] ?? '0', 10)
      if (major >= 15) return dir
    } catch {
      /* try next */
    }
  }
  return null
}
