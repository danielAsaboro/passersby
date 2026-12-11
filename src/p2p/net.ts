// Passersby P2P core.
//
// A browser can't open UDP sockets, so it can't be a HyperDHT node. Instead it
// speaks the @hyperswarm/dht-relay protocol over a WebSocket to a relay that is
// a real DHT node. We run the relay in NON-custodial mode: the browser keeps its
// secret key and runs the Noise handshake itself, so the relay only ever sees
// ciphertext. Hyperswarm runs on top of the relayed DHT unchanged.
//
// Pairing has no coordinator. Every free peer joins one lobby topic. On each
// lobby connection both sides open a Protomux "lobby" channel and say whether
// they're free. The peer with the LOWER public key proposes a room; the other
// accepts if it's still free. Because only the lower key proposes, two peers
// never propose to each other at once. The pair then opens a second Protomux
// channel, scoped to the room id, and chats over it.

import { EventEmitter } from 'events'
import b4a from 'b4a'
import c from 'compact-encoding'
import crypto from 'hypercore-crypto'
import Protomux from 'protomux'
import Hyperswarm from 'hyperswarm'
import RelayedDHT from '@hyperswarm/dht-relay'
import RelayStream from '@hyperswarm/dht-relay/ws'

// The lobby topic rotates every few minutes. DHT announcements outlive the tab
// that made them (a closed tab's record lingers for up to ~20 minutes), and
// every dead record costs a connection attempt that times out. Rotating the
// topic means a searcher only ever sees records from the last window or two.
export const LOBBY_WINDOW_MS = 3 * 60_000
export function lobbyTopic(window: number) {
  return crypto.hash(b4a.from(`passersby/lobby/v2/${window}`))
}
export const LOBBY = lobbyTopic(0) // kept for tests/tools; the app uses the rotating topic
const LOBBY_PROTOCOL = 'passersby/lobby/v1'
const CHAT_PROTOCOL = 'passersby/chat/v1'
const PROPOSE_TIMEOUT = 6000
const SKIP_MS = 90_000
const GRACE_MS = 5000
const SWEEP_MS = 3000
const MAX_LEN = 500

export type Phase = 'connecting' | 'searching' | 'chatting' | 'left' | 'offline'

export interface ChatMessage {
  id: string
  from: 'me' | 'stranger' | 'system'
  text: string
  at: number
}

// Hyperswarm 4.x calls a few DHT methods the relay client doesn't implement.
// They're all about long-lived native nodes (unannounce-on-leave, mobile
// suspend), so the browser can safely no-op them.
class BrowserDHT extends RelayedDHT {
  online = true
  randomized = false
  lookupAndUnannounce(topic: Buffer, _kp: unknown, opts?: unknown) {
    return this.lookup(topic, opts)
  }
  async suspend() {}
  async resume() {}
}

interface Peer {
  key: string
  conn: any
  mux: any
  lobby: any
  status: any
  propose: any
  answer: any
  free: boolean
}

type State =
  | { kind: 'idle' }
  | { kind: 'free' }
  | { kind: 'proposing'; peer: Peer; room: string; timer: ReturnType<typeof setTimeout> }
  | { kind: 'paired'; peer: Peer; room: string; chat: any; text: any; typing: any; bye: any; grace: ReturnType<typeof setTimeout> | null }

export class Passersby extends EventEmitter {
  phase: Phase = 'connecting'
  keyPair = crypto.keyPair()
  myKey = b4a.toString(this.keyPair.publicKey, 'hex')
  peers = new Map<string, Peer>()
  skip = new Map<string, number>()
  state: State = { kind: 'idle' }
  swarm: any = null
  dht: any = null
  lobbyPeers = 0
  private ws: WebSocket | null = null
  private relayUrl: string
  private socketFactory?: (url: string) => any
  private closing = false

  constructor(relayUrl: string, socketFactory?: (url: string) => any) {
    super()
    this.relayUrl = relayUrl
    this.socketFactory = socketFactory
  }

  get selfId() {
    return this.myKey.slice(0, 6)
  }

  async start() {
    const socket = this.socketFactory ? this.socketFactory(this.relayUrl) : new WebSocket(this.relayUrl)
    this.ws = socket
    socket.addEventListener?.('close', () => this.onRelayLost())
    socket.on?.('close', () => this.onRelayLost())

    this.dht = new (BrowserDHT as any)(new RelayStream(true, socket), {
      keyPair: this.keyPair,
      custodial: (globalThis as any).PASSERSBY_CUSTODIAL === true
    })
    this.swarm = new Hyperswarm({ dht: this.dht, keyPair: this.keyPair, maxPeers: 128, maxParallel: 32 })
    this.swarm.on('connection', (conn: any, info: any) => this.onConnection(conn, info))
    ;(globalThis as any).__passersby = this
    this.swarm.on('update', () => this.emitUpdate())

    await this.dht.ready()
    this.log('relay', 'Relay handshake done. Your key never left this tab.')
    this.search()
  }

  // ---- lobby topic ---------------------------------------------------------

  private lobbyTopics = new Map<number, Buffer>()
  private announced = new Set<number>()
  private lobbyTimer: ReturnType<typeof setTimeout> | null = null

  private currentWindow() {
    return Math.floor(Date.now() / LOBBY_WINDOW_MS)
  }

  private joinLobby() {
    const w = this.currentWindow()
    // Announce in the current window. Early in a window, also look (without
    // announcing) in the previous one, where most of the live peers still are.
    this.joinWindow(w, true)
    const into = Date.now() - w * LOBBY_WINDOW_MS
    if (into < 45_000) this.joinWindow(w - 1, false)
    for (const old of this.lobbyTopics.keys()) if (old < w - 1 || (old === w - 1 && into >= 45_000)) this.leaveWindow(old)
    if (this.lobbyTimer) clearTimeout(this.lobbyTimer)
    const next = into < 45_000 ? 45_000 - into : LOBBY_WINDOW_MS - into
    this.lobbyTimer = setTimeout(() => {
      if (this.state.kind === 'free' || this.state.kind === 'proposing') this.joinLobby()
    }, next + 50)
  }

  private joinWindow(w: number, announce: boolean) {
    if (this.lobbyTopics.has(w)) return
    const topic = lobbyTopic(w)
    this.lobbyTopics.set(w, topic)
    this.swarm.join(topic, { server: announce, client: true })
    if (announce) this.announced.add(w)
    if (announce) this.log('lobby', `Announcing on lobby topic ${hex(topic).slice(0, 8)}…`)
  }

  private leaveWindow(w: number) {
    const topic = this.lobbyTopics.get(w)
    if (!topic) return
    this.lobbyTopics.delete(w)
    this.swarm.leave(topic).catch(() => {})
    // Hyperswarm only unannounces when its query reported closest nodes, which
    // the relayed DHT never does, so withdraw our record ourselves. Each DHT
    // node asks this tab to sign the unannounce, so it only works while we're
    // alive; a closed tab's record is left to expire, which the rotating topic
    // keeps cheap.
    if (this.announced.delete(w)) this.dht.unannounce(topic, this.keyPair).catch(() => {})
  }

  // Hyperswarm only re-runs a topic lookup every ~10 minutes. Two tabs that
  // open within a second of each other both look before the other has
  // announced, and then wait forever. While we're searching, look again every
  // few seconds and dial anyone new directly.
  private sweeping = false
  private sweepTimer: ReturnType<typeof setInterval> | null = null
  private dialed = new Map<string, number>()

  private startSweeping() {
    if (this.sweepTimer) return
    setTimeout(() => this.sweep(), 1500) // right after our own announce lands
    this.sweepTimer = setInterval(() => this.sweep(), SWEEP_MS)
  }

  private stopSweeping() {
    if (this.sweepTimer) clearInterval(this.sweepTimer)
    this.sweepTimer = null
  }

  private async sweep() {
    if (this.state.kind !== 'free' || this.sweeping) return
    this.sweeping = true
    try {
      for (const topic of this.lobbyTopics.values()) {
        for await (const data of this.dht.lookup(topic)) {
          for (const peer of data.peers || []) {
            const key = hex(peer.publicKey)
            if (key === this.myKey || this.peers.has(key) || this.skipped(key)) continue
            const last = this.dialed.get(key) || 0
            if (Date.now() - last < 30_000) continue
            this.dialed.set(key, Date.now())
            this.swarm.joinPeer(peer.publicKey)
            setTimeout(() => this.swarm.leavePeer(peer.publicKey), 12_000)
          }
        }
      }
    } catch {
      // a failed lookup just waits for the next sweep
    } finally {
      this.sweeping = false
    }
  }

  private leaveLobby() {
    this.stopSweeping()
    if (this.lobbyTimer) clearTimeout(this.lobbyTimer)
    this.lobbyTimer = null
    for (const w of [...this.lobbyTopics.keys()]) this.leaveWindow(w)
  }

  // ---- public actions ------------------------------------------------------

  search() {
    if (this.state.kind === 'paired') this.leave()
    this.setState({ kind: 'free' })
    this.setPhase('searching')
    this.joinLobby()
    this.startSweeping()
    this.broadcastStatus()
    this.tryMatch()
  }

  send(text: string) {
    const s = this.state
    if (s.kind !== 'paired') return false
    const body = text.trim().slice(0, MAX_LEN)
    if (!body) return false
    const msg = { id: randomId(), body, at: Date.now() }
    try { s.text.send(msg) } catch { return false }
    this.emit('message', { id: msg.id, from: 'me', text: body, at: msg.at } as ChatMessage)
    return true
  }

  setTyping(on: boolean) {
    const s = this.state
    if (s.kind === 'paired') { try { s.typing?.send(on) } catch {} }
  }

  // Leave the current stranger. Doesn't start searching; the UI decides.
  leave() {
    const s = this.state
    if (s.kind !== 'paired') return
    this.skip.set(s.peer.key, Date.now() + SKIP_MS)
    if (s.grace) clearTimeout(s.grace)
    try { s.bye?.send(null) } catch {}
    try { s.chat?.close() } catch {}
    this.setState({ kind: 'idle' })
    this.setPhase('left')
    this.broadcastStatus()
  }

  async destroy() {
    this.closing = true
    this.leave()
    this.leaveLobby()
    await this.swarm?.destroy().catch(() => {})
    try { this.ws?.close() } catch {}
  }

  // ---- lobby ---------------------------------------------------------------

  private onConnection(conn: any, _info: any) {
    const key = b4a.toString(conn.remotePublicKey, 'hex')
    conn.on('error', (e: any) => { if ((globalThis as any).PASSERSBY_DEBUG) console.log('conn error', e) })
    // Protomux.from() only caches the mux on stream.userData when it is null;
    // the relay's stream leaves it undefined, so keep our own reference.
    if (conn.userData === undefined) conn.userData = null
    const mux = Protomux.from(conn)

    const peer: Peer = { key, conn, mux, lobby: null, status: null, propose: null, answer: null, free: false }
    const lobby = mux.createChannel({
      protocol: LOBBY_PROTOCOL,
      onopen: () => this.sendStatus(peer),
      onclose: () => this.dropPeer(peer)
    })
    if (!lobby) return
    peer.lobby = lobby
    peer.status = lobby.addMessage({
      encoding: c.bool,
      onmessage: (free: boolean) => {
        peer.free = free
        this.emitUpdate()
        this.tryMatch()
      }
    })
    peer.propose = lobby.addMessage({
      encoding: c.fixed32,
      onmessage: (room: Buffer) => this.onPropose(peer, b4a.toString(room, 'hex'))
    })
    peer.answer = lobby.addMessage({
      encoding: c.json,
      onmessage: (a: { room: string; ok: boolean }) => this.onAnswer(peer, a)
    })
    this.peers.set(key, peer)
    lobby.open()
    this.log('peer', `Noise session with ${key.slice(0, 6)}…`)
    conn.once('close', () => this.dropPeer(peer))

    // Hyperswarm can replace a connection (two peers dialling each other at
    // once, or a reconnect). If we're mid-chat with this key, carry the room
    // over to the new connection instead of telling the user they left.
    const s = this.state
    if (s.kind === 'paired' && s.peer.key === key && s.peer !== peer) {
      this.openChat(peer, s.room)
    }
    this.emitUpdate()
  }

  private dropPeer(peer: Peer) {
    if (this.peers.get(peer.key) !== peer) return // an older duplicate
    this.peers.delete(peer.key)
    const s = this.state
    if (s.kind === 'proposing' && s.peer === peer) {
      clearTimeout(s.timer)
      this.setState({ kind: 'free' })
      this.tryMatch()
    }
    if (s.kind === 'paired' && s.peer === peer) this.startGrace()
    this.emitUpdate()
  }

  // The connection under a chat dropped without a goodbye. Give Hyperswarm a
  // few seconds to reconnect before we call it.
  private startGrace() {
    const s = this.state
    if (s.kind !== 'paired' || s.grace) return
    s.grace = setTimeout(() => {
      const now = this.state
      if (now === s) this.strangerLeft()
    }, GRACE_MS)
  }

  private isFree() {
    return this.state.kind === 'free'
  }

  private sendStatus(peer: Peer) {
    try { peer.status.send(this.state.kind === 'free' || this.state.kind === 'proposing') } catch {}
  }

  private broadcastStatus() {
    for (const p of this.peers.values()) this.sendStatus(p)
  }

  private skipped(key: string) {
    const until = this.skip.get(key)
    if (!until) return false
    if (until < Date.now()) { this.skip.delete(key); return false }
    return true
  }

  private tryMatch() {
    if (!this.isFree()) return
    const candidates = [...this.peers.values()].filter(
      (p) => p.free && p.key > this.myKey && !this.skipped(p.key)
    )
    if (!candidates.length) return
    const peer = candidates[Math.floor(Math.random() * candidates.length)]
    const room = crypto.randomBytes(32)
    const roomHex = b4a.toString(room, 'hex')
    const timer = setTimeout(() => {
      const s = this.state
      if (s.kind === 'proposing' && s.room === roomHex) {
        this.setState({ kind: 'free' })
        this.tryMatch()
      }
    }, PROPOSE_TIMEOUT)
    this.setState({ kind: 'proposing', peer, room: roomHex, timer })
    this.log('propose', `Proposing room ${roomHex.slice(0, 6)}… to ${peer.key.slice(0, 6)}…`)
    peer.propose.send(room)
  }

  private onPropose(peer: Peer, room: string) {
    // Only the lower key may propose. Anything else is a confused or hostile peer.
    const ok = this.isFree() && peer.key < this.myKey && !this.skipped(peer.key)
    peer.answer.send({ room, ok })
    if (ok) this.pair(peer, room)
  }

  private onAnswer(peer: Peer, a: { room: string; ok: boolean }) {
    const s = this.state
    if (s.kind !== 'proposing' || s.peer !== peer || s.room !== a.room) return
    clearTimeout(s.timer)
    if (a.ok) return this.pair(peer, a.room)
    this.setState({ kind: 'free' })
    // Give the other side a moment to broadcast that it's busy.
    setTimeout(() => this.tryMatch(), 300)
  }

  // ---- chat ----------------------------------------------------------------

  private pair(peer: Peer, room: string) {
    this.setState({ kind: 'paired', peer, room, chat: null, text: null, typing: null, bye: null, grace: null })
    this.openChat(peer, room)
    this.broadcastStatus()
    // Stop advertising in the lobby while we're talking.
    this.leaveLobby()
    this.log('paired', `Room ${room.slice(0, 6)}… open with ${peer.key.slice(0, 6)}…`)
    this.setPhase('chatting')
    this.emit('paired', { stranger: peer.key.slice(0, 6), room: room.slice(0, 8) })
  }

  // The chat is its own Protomux channel, scoped by the room id, riding the
  // same encrypted connection as the lobby.
  private openChat(peer: Peer, room: string) {
    const s = this.state
    if (s.kind !== 'paired') return
    const chat = peer.mux.createChannel({
      protocol: CHAT_PROTOCOL,
      id: b4a.from(room, 'hex'),
      onopen: () => {
        const now = this.state
        if (now.kind === 'paired' && now.chat === chat && now.grace) {
          clearTimeout(now.grace)
          now.grace = null
        }
      },
      onclose: () => {
        const now = this.state
        if (now.kind === 'paired' && now.chat === chat) this.startGrace()
      }
    })
    if (!chat) return
    const text = chat.addMessage({
      encoding: c.json,
      onmessage: (m: { id: string; body: string; at: number }) => {
        if (typeof m?.body !== 'string') return
        this.emit('typing', false)
        this.emit('message', {
          id: String(m.id),
          from: 'stranger',
          text: m.body.slice(0, MAX_LEN),
          at: Date.now()
        } as ChatMessage)
      }
    })
    const typing = chat.addMessage({
      encoding: c.bool,
      onmessage: (on: boolean) => this.emit('typing', !!on)
    })
    const bye = chat.addMessage({
      encoding: c.none,
      onmessage: () => {
        const now = this.state
        if (now.kind === 'paired' && now.room === room) this.strangerLeft()
      }
    })
    const old = s.chat
    s.peer = peer
    s.chat = chat
    s.text = text
    s.typing = typing
    s.bye = bye
    chat.open()
    if (old) { try { old.close() } catch {} }
  }

  private strangerLeft() {
    const s = this.state
    if (s.kind !== 'paired') return
    this.skip.set(s.peer.key, Date.now() + SKIP_MS)
    if (s.grace) clearTimeout(s.grace)
    try { s.chat?.close() } catch {}
    this.setState({ kind: 'idle' })
    this.emit('typing', false)
    this.setPhase('left')
    this.broadcastStatus()
  }

  private onRelayLost() {
    if (this.closing) return
    this.setPhase('offline')
  }

  // ---- plumbing ------------------------------------------------------------

  private log(kind: string, text: string) {
    this.emit('log', { kind, text, at: Date.now() })
  }

  private setState(s: State) {
    this.state = s
  }

  private setPhase(p: Phase) {
    if (this.phase === p) return
    this.phase = p
    this.emit('phase', p)
  }

  private emitUpdate() {
    this.lobbyPeers = this.peers.size
    this.emit('update', {
      peers: this.peers.size,
      free: [...this.peers.values()].filter((p) => p.free).length
    })
  }
}

function hex(b: Uint8Array) {
  return b4a.toString(b, 'hex')
}

function randomId() {
  return b4a.toString(crypto.randomBytes(8), 'hex')
}
