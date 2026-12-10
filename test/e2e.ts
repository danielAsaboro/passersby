(globalThis as any).PASSERSBY_CUSTODIAL = process.env.CUSTODIAL === '1';
import createTestnet from 'hyperdht/testnet.js'
import WebSocket from 'ws'
import { startRelay } from '../server/relay.mjs'
import { Passersby } from '../src/p2p/net.ts'

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const until = async (fn: () => boolean, ms = 20000, what = '') => {
  const end = Date.now() + ms
  while (!fn()) { if (Date.now() > end) throw new Error('timeout: ' + what); await wait(50) }
}

const testnet = await createTestnet(4)
const relay = await startRelay({ port: 0, bootstrap: testnet.bootstrap, quiet: true })
const url = `ws://127.0.0.1:${relay.port}/relay`
const mk = (name: string) => {
  const p = new Passersby(url, (u) => new WebSocket(u))
  const inbox: string[] = []
  p.on('message', (m) => { if (m.from === 'stranger') inbox.push(m.text) })
  p.on('phase', (ph) => console.log(name, '->', ph))
  return Object.assign(p, { inbox, name })
}
const t0 = Date.now()
const a = mk('A'), b = mk('B')
await Promise.all([a.start(), b.start()])
await until(() => a.phase === 'chatting' && b.phase === 'chatting', 30000, 'pair A,B')
console.log('paired in', Date.now() - t0, 'ms')
let typing = false
b.on('typing', (on) => { typing = on })
await wait(300)
a.setTyping(true)
await until(() => typing, 5000, 'typing')
a.send('hello stranger'); b.send('hi back')
await until(() => b.inbox.includes('hello stranger') && a.inbox.includes('hi back'), 5000, 'messages')
console.log('messages ok, typing ok')

// C arrives; A leaves B. B and C should pair, A should not re-pair with B.
const c = mk('C')
await c.start()
a.leave()
await until(() => b.phase === 'left', 5000, 'B sees left')
b.search()
await until(() => b.phase === 'chatting' && c.phase === 'chatting', 30000, 'pair B,C')
console.log('B,C paired after skip')
a.search()
await wait(3000)
console.log('A phase (should be searching):', a.phase)
await Promise.all([a.destroy(), b.destroy(), c.destroy()])
await relay.close(); await testnet.destroy()
console.log('ALL OK')
process.exit(0)
