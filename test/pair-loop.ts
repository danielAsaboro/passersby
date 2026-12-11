// Back-to-back pairing against a running relay: RELAY=ws://... tsx test/pair-loop.ts 8
import WebSocket from 'ws'
import { Passersby } from '../src/p2p/net.ts'
const url = process.env.RELAY || 'ws://127.0.0.1:8787/relay'
const N = +(process.argv[2] || 6)
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
let ok = 0
for (let r = 0; r < N; r++) {
  const a = new Passersby(url, (u) => new WebSocket(u)), b = new Passersby(url, (u) => new WebSocket(u))
  const t = Date.now()
  await Promise.all([a.start(), b.start()])
  const end = Date.now() + 45000
  while (Date.now() < end && !(a.phase === 'chatting' && b.phase === 'chatting')) await wait(100)
  const good = a.phase === 'chatting' && b.phase === 'chatting' && (a.state as any).peer?.key === b.myKey
  if (good) ok++
  const diag = good ? '' : JSON.stringify([a, b].map((p) => ({ me: p.myKey.slice(0, 6), phase: p.phase, conns: p.swarm.connections.size, connecting: p.swarm.connecting, swarmPeers: p.swarm.peers.size, lobby: [...p.peers.keys()].map((k) => k.slice(0, 6)) })))
  console.log(`run ${r}: ${good ? 'OK' : 'FAIL'} ${((Date.now() - t) / 1000).toFixed(1)}s ${diag}`)
  await Promise.all([a.destroy(), b.destroy()])
  await wait(1000)
}
console.log(`${ok}/${N} paired`)
process.exit(0)
