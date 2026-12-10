(globalThis as any).PASSERSBY_CUSTODIAL = process.env.CUSTODIAL === '1';
import WebSocket from 'ws'
import { Passersby } from '../src/p2p/net.ts'
const url = process.env.RELAY || 'ws://127.0.0.1:8787/relay'
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const a = new Passersby(url, (u) => new WebSocket(u)), b = new Passersby(url, (u) => new WebSocket(u))
await Promise.all([a.start(), b.start()])
const end = Date.now() + 20000
while (Date.now() < end && !(a.phase === 'chatting' && b.phase === 'chatting')) await wait(100)
console.log('A', a.phase, a.peers.size, 'B', b.phase, b.peers.size)
process.exit(0)
