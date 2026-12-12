// One Passersby instance per tab, outside React, held in small Zustand stores.
// Keeping the network out of components stops StrictMode double-mounts from
// opening two relay sockets, and makes the UI a pure function of network state.
//
// Three stores, one per concern:
//   session: who you are talking to and what was said (the chat)
//   network: lobby counts and the event log (what the inspector shows)
//   ui:      window-only prefs (is the inspector open), persisted
// Log lines and lobby counts land in `network`, so they never touch the chat.
// Screens read through the named hooks at the bottom; actions are events.

import { useStore } from 'zustand'
import { createStore } from 'zustand/vanilla'
import { createJSONStorage, devtools, persist } from 'zustand/middleware'
import { useShallow } from 'zustand/react/shallow'
import { Passersby, type ChatMessage, type Phase } from './net.ts'

export interface LogLine { kind: string; text: string; at: number }

export interface Session {
  phase: Phase | 'idle'
  messages: ChatMessage[]
  strangerTyping: boolean
  me: string
  stranger: string | null
  room: string | null
  pairedAt: number | null
  chats: number
  relayUrl: string
  leftBy: 'me' | 'stranger' | null
}

export interface Network {
  peers: number
  freePeers: number
  log: LogLine[]
}

export interface Ui {
  inspectorOpen: boolean
}

// What the store needs from the network. Passersby provides it; tests pass a fake.
export interface Net {
  myKey: string
  state: { kind: string; peer?: { key: string }; room?: string }
  on(event: string, fn: (...args: any[]) => void): unknown
  start(): Promise<void>
  send(text: string): boolean
  setTyping(on: boolean): void
  search(): void
  leave(): void
  destroy(): Promise<void>
}

export function relayUrl() {
  const q = new URLSearchParams(location.search).get('relay')
  if (q) return q
  const env = import.meta.env.VITE_RELAY_URL as string | undefined
  if (env) return env
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/relay`
}

// Keep the last 40 lines plus the new one.
const LOG_KEEP = 40

const initialSession = (): Session => ({
  phase: 'idle', messages: [], strangerTyping: false,
  me: '', stranger: null, room: null, pairedAt: null, chats: 0, relayUrl: relayUrl(), leftBy: null
})
const initialNetwork = (): Network => ({ peers: 0, freePeers: 0, log: [] })
const initialUi = (): Ui => ({ inspectorOpen: typeof window !== 'undefined' && window.innerWidth > 1100 })

const dev = import.meta.env.DEV

const sessionStore = createStore<Session>()(devtools(initialSession, { name: 'passersby/session', enabled: dev }))
const networkStore = createStore<Network>()(devtools(initialNetwork, { name: 'passersby/network', enabled: dev }))

// Only a UI pref is persisted. Never persist keys, messages or identity here.
const uiStore = createStore<Ui>()(
  devtools(
    persist(initialUi, {
      name: 'pb-ui',
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({ inspectorOpen: s.inspectorOpen }),
      migrate: (persisted) => ({ inspectorOpen: Boolean((persisted as Partial<Ui> | null)?.inspectorOpen) })
    }),
    { name: 'passersby/ui', enabled: dev }
  )
)

// Raw stores: for tests and non-React code only. Screens use the hooks below.
export const rawStores = { session: sessionStore, network: networkStore, ui: uiStore }

const session = sessionStore.setState
const network = networkStore.setState

let makeNet = (url: string): Net => new Passersby(url) as unknown as Net
let net: Net | null = null
let selfLeft = false

// Network events, named so devtools shows what happened.
const on = {
  connecting(me: string) {
    session({ phase: 'connecting', me }, false, 'net/connecting')
    network({ log: [{ kind: 'relay', text: `Opening WebSocket to ${new URL(sessionStore.getState().relayUrl).host}`, at: Date.now() }] }, false, 'net/connecting')
  },
  phaseChanged(phase: Phase) {
    const patch: Partial<Session> = { phase }
    if (phase === 'searching') Object.assign(patch, { messages: [], stranger: null, room: null, strangerTyping: false, pairedAt: null })
    if (phase === 'left') { patch.leftBy = selfLeft ? 'me' : 'stranger'; selfLeft = false }
    session(patch, false, `net/phase:${phase}`)
  },
  paired() {
    const s = net?.state
    if (s?.kind !== 'paired' || !s.peer) return
    const key = s.peer.key
    session((st) => ({ stranger: key, room: s.room ?? null, pairedAt: Date.now(), chats: st.chats + 1, messages: [] }), false, 'net/paired')
  },
  messageReceived(m: ChatMessage) {
    session((st) => ({ messages: [...st.messages, m], strangerTyping: m.from === 'stranger' ? false : st.strangerTyping }), false, 'net/message')
  },
  strangerTyping(on: boolean) {
    session({ strangerTyping: on }, false, 'net/typing')
  },
  lobbyUpdated(u: { peers: number; free: number }) {
    network({ peers: u.peers, freePeers: u.free }, false, 'net/lobby')
  },
  logged(l: LogLine) {
    network((st) => ({ log: [...st.log.slice(-LOG_KEEP), l] }), false, 'net/log')
  },
  startFailed(err: unknown) {
    session({ phase: 'offline' }, false, 'net/startFailed')
    network((st) => ({ log: [...st.log, { kind: 'error', text: String((err as Error)?.message || err), at: Date.now() }] }), false, 'net/startFailed')
  }
}

export const stranger = {
  async start() {
    // Guard against a second start (StrictMode double-mount): one socket per tab.
    if (net) return
    net = makeNet(sessionStore.getState().relayUrl)
    on.connecting(net.myKey)
    net.on('phase', on.phaseChanged)
    net.on('paired', on.paired)
    net.on('message', on.messageReceived)
    net.on('typing', on.strangerTyping)
    net.on('update', on.lobbyUpdated)
    net.on('log', on.logged)
    try {
      await net.start()
    } catch (err) {
      on.startFailed(err)
    }
  },
  send(text: string) { return net?.send(text) ?? false },
  typing(on: boolean) { net?.setTyping(on) },
  next() {
    if (!net) return
    if (sessionStore.getState().phase === 'chatting') {
      selfLeft = true
      net.leave()
    } else {
      net.search()
    }
  },
  async restart() {
    const old = net
    net = null
    await old?.destroy()
    session({ messages: [] }, false, 'restart')
    network({ log: [] }, false, 'restart')
    await this.start()
  }
}

export const ui = {
  toggleInspector() { uiStore.setState((s) => ({ inspectorOpen: !s.inspectorOpen }), false, 'ui/toggleInspector') },
  closeInspector() { uiStore.setState({ inspectorOpen: false }, false, 'ui/closeInspector') }
}

// Dev and perf builds only (see main.tsx): an offline session with N synthetic
// messages, for measuring the thread. Everything goes through the same events
// the network would fire, so it exercises the real store paths. Production
// builds never reference this, so it is tree-shaken out.
const inertNet = (): Net => ({
  myKey: 'f0'.repeat(32),
  state: { kind: 'idle' },
  on: () => undefined,
  start: async () => {},
  send: () => false,
  setTyping: () => {},
  search: () => {},
  leave: () => {},
  destroy: async () => {}
})

export const synthetic = {
  // Takes over this tab's session: no relay socket is opened.
  async seed(n: number) {
    if (!net) makeNet = inertNet
    await stranger.start()
    const words = 'so where are you from honestly I have never talked to anyone this way before and it is a little strange but nice'.split(' ')
    const t0 = Date.now() - n * 1000
    const messages: ChatMessage[] = Array.from({ length: n }, (_, i) => ({
      id: `syn${i}`,
      // Runs of one to three messages per side, like a real conversation.
      from: (i % 7 < 3 ? 'me' : 'stranger'),
      text: words.slice(i % 11, (i % 11) + 3 + ((i * 7) % 17)).join(' ') + ` #${i}`,
      at: t0 + i * 1000
    }))
    net!.state = { kind: 'paired', peer: { key: 'e1'.repeat(32) }, room: 'd2'.repeat(32) }
    on.paired()
    on.phaseChanged('chatting')
    session({ messages }, false, 'synthetic/seed')
  },
  receive(text: string, from: ChatMessage['from'] = 'stranger') {
    on.messageReceived({ id: `syn${Date.now()}-${Math.random()}`, from, text, at: Date.now() })
  },
  typing(on_: boolean) { on.strangerTyping(on_) },
  log(text: string) { on.logged({ kind: 'dht', text, at: Date.now() }) },
  lobby(peers: number, free: number) { on.lobbyUpdated({ peers, free }) }
}

// Closing the tab: say goodbye to the stranger and withdraw our lobby record
// right away, instead of leaving them to time out.
if (typeof window !== 'undefined') window.addEventListener('pagehide', () => { net?.destroy() })

// Named hooks. Single values are atomic; objects go through useShallow, so a
// lobby count or a log line does not re-render the message thread.
export const usePhase = () => useStore(sessionStore, (s) => s.phase)
export const useLeftBy = () => useStore(sessionStore, (s) => s.leftBy)
export const useStrangerKey = () => useStore(sessionStore, (s) => s.stranger)
export const useThread = () =>
  useStore(sessionStore, useShallow((s) => ({ messages: s.messages, strangerTyping: s.strangerTyping, pairedAt: s.pairedAt })))
export const useSessionFacts = () =>
  useStore(sessionStore, useShallow((s) => ({ relayUrl: s.relayUrl, me: s.me, stranger: s.stranger, room: s.room, chats: s.chats })))
export const useLobby = () => useStore(networkStore, useShallow((s) => ({ peers: s.peers, freePeers: s.freePeers })))
export const useLog = () => useStore(networkStore, (s) => s.log)
export const useInspectorOpen = () => useStore(uiStore, (s) => s.inspectorOpen)

// Tests only: swap the network for a fake and start every store clean.
export async function resetForTest(factory?: (url: string) => Net) {
  const old = net
  net = null
  selfLeft = false
  await old?.destroy()
  if (factory) makeNet = factory
  sessionStore.setState(initialSession(), true)
  networkStore.setState(initialNetwork(), true)
  uiStore.setState(initialUi(), true)
  uiStore.persist.clearStorage()
}
