// One Passersby instance per tab, outside React, held in a Zustand store.
// Keeping the network out of components stops StrictMode double-mounts from
// opening two relay sockets, and makes the UI a pure function of network state.
// Components subscribe to the slice they draw, so a lobby count or a log line
// does not re-render the message thread.

import { useStore } from 'zustand'
import { createStore } from 'zustand/vanilla'
import { useShallow } from 'zustand/react/shallow'
import { Passersby, type ChatMessage, type Phase } from './net.ts'

export interface LogLine { kind: string; text: string; at: number }

export interface Snapshot {
  phase: Phase | 'idle'
  messages: ChatMessage[]
  strangerTyping: boolean
  peers: number
  freePeers: number
  log: LogLine[]
  me: string
  stranger: string | null
  room: string | null
  pairedAt: number | null
  chats: number
  relayUrl: string
  leftBy: 'me' | 'stranger' | null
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

const initial = (): Snapshot => ({
  phase: 'idle', messages: [], strangerTyping: false, peers: 0, freePeers: 0, log: [],
  me: '', stranger: null, room: null, pairedAt: null, chats: 0, relayUrl: relayUrl(), leftBy: null
})

export const store = createStore<Snapshot>()(initial)
const { getState: get, setState: set } = store

let makeNet = (url: string): Net => new Passersby(url) as unknown as Net
let net: Net | null = null
let selfLeft = false

export const stranger = {
  async start() {
    if (net) return
    net = makeNet(get().relayUrl)
    set({ phase: 'connecting', me: net.myKey, log: [{ kind: 'relay', text: `Opening WebSocket to ${new URL(get().relayUrl).host}`, at: Date.now() }] })
    net.on('phase', (phase: Phase) => {
      const patch: Partial<Snapshot> = { phase }
      if (phase === 'searching') Object.assign(patch, { messages: [], stranger: null, room: null, strangerTyping: false, pairedAt: null })
      if (phase === 'left') { patch.leftBy = selfLeft ? 'me' : 'stranger'; selfLeft = false }
      set(patch)
    })
    net.on('paired', () => {
      const s = net?.state
      if (s?.kind !== 'paired' || !s.peer) return
      set((st) => ({ stranger: s.peer!.key, room: s.room ?? null, pairedAt: Date.now(), chats: st.chats + 1, messages: [] }))
    })
    net.on('message', (m: ChatMessage) => set((st) => ({ messages: [...st.messages, m], strangerTyping: m.from === 'stranger' ? false : st.strangerTyping })))
    net.on('typing', (on: boolean) => set({ strangerTyping: on }))
    net.on('update', (u: { peers: number; free: number }) => set({ peers: u.peers, freePeers: u.free }))
    net.on('log', (l: LogLine) => set((st) => ({ log: [...st.log.slice(-40), l] })))
    try {
      await net.start()
    } catch (err) {
      set((st) => ({ phase: 'offline', log: [...st.log, { kind: 'error', text: String((err as Error)?.message || err), at: Date.now() }] }))
    }
  },
  send(text: string) { return net?.send(text) ?? false },
  typing(on: boolean) { net?.setTyping(on) },
  next() {
    if (!net) return
    if (get().phase === 'chatting') {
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
    set({ messages: [], log: [] })
    await this.start()
  }
}

// Closing the tab: say goodbye to the stranger and withdraw our lobby record
// right away, instead of leaving them to time out.
if (typeof window !== 'undefined') window.addEventListener('pagehide', () => { net?.destroy() })

// Subscribe to one slice. A selector that builds an object is compared field by
// field, so it re-renders only when one of those fields changes.
export function useStranger<T>(pick: (s: Snapshot) => T): T {
  return useStore(store, useShallow(pick))
}

// Tests only: swap the network for a fake and start from a clean store.
export async function resetForTest(factory?: (url: string) => Net) {
  const old = net
  net = null
  selfLeft = false
  await old?.destroy()
  if (factory) makeNet = factory
  set(initial(), true)
}
