// Passersby relay: one Node process that
//   1. is a real HyperDHT node (UDP), and
//   2. relays that DHT to browsers over WebSocket at /relay (@hyperswarm/dht-relay),
//   3. serves the built web app from ../dist.
//
// Browsers connect non-custodially, so the relay never holds their keys and
// only forwards Noise ciphertext between peers.

import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import DHT from 'hyperdht'
import { WebSocketServer } from 'ws'
import { relay } from '@hyperswarm/dht-relay'
import Stream from '@hyperswarm/dht-relay/ws'

const here = path.dirname(fileURLToPath(import.meta.url))
const DIST = path.resolve(here, '../dist')
const PORT = Number(process.env.PORT || 8787)
const HOST = process.env.HOST || '0.0.0.0'
const MAX_CLIENTS = Number(process.env.MAX_CLIENTS || 500)

export function startRelay({ port = PORT, host = HOST, bootstrap, dist = DIST, quiet = false } = {}) {
  const dht = new DHT(bootstrap ? { bootstrap } : {})
  const clients = new Set()
  const log = (...a) => { if (!quiet) console.log(new Date().toISOString(), ...a) }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x')
    if (url.pathname === '/health') {
      res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' })
      return res.end(JSON.stringify({ ok: true, clients: clients.size, dht: dht.firewalled === false ? 'public' : 'firewalled' }))
    }
    serveStatic(dist, url.pathname, res)
  })

  const wss = new WebSocketServer({ server, path: '/relay', maxPayload: 1 << 20 })
  wss.on('connection', (socket, req) => {
    if (clients.size >= MAX_CLIENTS) return socket.close(1013, 'busy')
    clients.add(socket)
    log('browser joined', clients.size)
    socket.on('close', () => { clients.delete(socket); log('browser left', clients.size) })
    socket.on('error', () => {})
    relay(dht, new Stream(false, socket))
  })

  return new Promise((resolve) => {
    server.listen(port, host, () => {
      log(`passersby relay on http://${host}:${server.address().port}  (ws path /relay)`)
      resolve({
        port: server.address().port,
        dht,
        async close () {
          for (const s of clients) s.terminate()
          await new Promise((r) => server.close(r))
          await dht.destroy()
        }
      })
    })
  })
}

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2'
}

function serveStatic (dist, pathname, res) {
  let file = path.normalize(path.join(dist, decodeURIComponent(pathname)))
  if (!file.startsWith(dist)) { res.writeHead(403); return res.end() }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dist, 'index.html')
  if (!fs.existsSync(file)) { res.writeHead(404); return res.end('build the web app first: npm run build') }
  const ext = path.extname(file)
  res.writeHead(200, {
    'content-type': TYPES[ext] || 'application/octet-stream',
    'cache-control': file.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache'
  })
  fs.createReadStream(file).pipe(res)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // --testnet runs a private in-process DHT, for offline development and tests.
  let bootstrap
  if (process.argv.includes('--testnet')) {
    const { default: createTestnet } = await import('hyperdht/testnet.js')
    const testnet = await createTestnet(4)
    bootstrap = testnet.bootstrap
    console.log('using a local testnet DHT')
  }
  const r = await startRelay({ bootstrap })
  const bye = async () => { await r.close(); process.exit(0) }
  process.on('SIGINT', bye)
  process.on('SIGTERM', bye)
  // A misbehaving client must never take every other chat down with it.
  process.on('uncaughtException', (err) => console.error('uncaught', err))
}
