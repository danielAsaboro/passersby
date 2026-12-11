import { EventEmitter } from 'events'
import type { ChatMessage, Phase } from '../../src/p2p/net.ts'
import type { Net } from '../../src/p2p/store.ts'

// Stands in for Passersby: the same events and methods, driven by the test.
export class FakeNet extends EventEmitter implements Net {
  myKey = 'a1'.repeat(32)
  state: Net['state'] = { kind: 'idle' }
  sent: string[] = []
  typing: boolean[] = []
  searches = 0
  leaves = 0
  destroyed = false
  failStart: Error | null = null

  async start() {
    if (this.failStart) throw this.failStart
    this.phase('searching')
  }

  phase(p: Phase) { this.emit('phase', p) }

  pair(key = 'b2'.repeat(32)) {
    this.state = { kind: 'paired', peer: { key }, room: 'c3'.repeat(32) }
    this.emit('paired')
    this.phase('chatting')
  }

  hear(text: string) {
    this.emit('message', { id: `s${Date.now()}${text}`, from: 'stranger', text, at: Date.now() } as ChatMessage)
  }

  send(text: string) {
    if (this.state.kind !== 'paired') return false
    this.sent.push(text.trim())
    this.emit('message', { id: `m${this.sent.length}`, from: 'me', text: text.trim(), at: Date.now() } as ChatMessage)
    return true
  }

  setTyping(on: boolean) { this.typing.push(on) }

  search() { this.searches++; this.state = { kind: 'free' }; this.phase('searching') }

  leave() { this.leaves++; this.state = { kind: 'idle' }; this.phase('left') }

  async destroy() { this.destroyed = true }
}
