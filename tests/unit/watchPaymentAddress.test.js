// @vitest-environment jsdom
import { createRequire } from 'node:module'
import { ChronikClient } from 'chronik-client'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const { WebSocketServer } = createRequire(import.meta.url)('ws')

// The real chronik-client against a local socket server that keeps dropping the
// connection, the way a sleeping laptop does. Guards the bug where every
// reconnect doubled the subscription list until the browser killed the tab.
const LOKAD = '504f5752'
let server
let watchLokadId
const conns = [] // { socket, messages }
const openSocket = vi.spyOn(ChronikClient.prototype, 'ws')

// chronik-client opens a throwaway probe socket first; only the real one stays.
const live = () => conns.filter((c) => c.socket.readyState === 1)
const settledConn = async (after = null) => {
  let found
  await vi.waitFor(
    () => {
      found = live().at(-1)
      expect(live()).toHaveLength(1)
      expect(found).not.toBe(after)
      expect(conns.length % 2).toBe(0)
    },
    { timeout: 5000, interval: 10 },
  )
  await new Promise((r) => setTimeout(r, 60)) // let every queued frame arrive
  return found
}
const dropAndReconnect = async (conn) => {
  conn.socket.close(1001)
  return settledConn(conn)
}

beforeAll(async () => {
  server = new WebSocketServer({ port: 0, host: '127.0.0.1' })
  await new Promise((r) => server.once('listening', r))
  server.on('connection', (socket) => {
    const conn = { socket, messages: 0 }
    conns.push(conn)
    socket.on('message', () => (conn.messages += 1))
  })
  vi.doMock('@/lib/ecash/chronikEndpoints', () => ({
    CHRONIK_URLS: [`http://127.0.0.1:${server.address().port}`],
  }))
  ;({ watchLokadId } = await import('@/lib/ecash/watchPaymentAddress'))
})

afterAll(() => {
  // The app keeps this socket open for ever; close it for good here.
  for (const { value } of openSocket.mock.results) value.close()
  vi.doUnmock('@/lib/ecash/chronikEndpoints')
  server.close()
})

describe('shared Chronik socket', () => {
  it('re-subscribes once per reconnect, and not at all after the watch ends', async () => {
    const stop = watchLokadId(LOKAD, () => {})
    let conn = await settledConn()
    const sent = [conn.messages]
    for (let i = 0; i < 8; i += 1) {
      conn = await dropAndReconnect(conn)
      sent.push(conn.messages)
    }
    expect(sent).toEqual(Array(9).fill(1))

    stop()
    conn = await dropAndReconnect(conn)
    expect(conn.messages).toBe(0)
  })
})
