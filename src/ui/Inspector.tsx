import { useStranger } from '../p2p/store.ts'

// A live look under the hood: what the browser is actually doing on the
// Holepunch stack right now.
export function Inspector({ onClose }: { onClose: () => void }) {
  const s = useStranger((s) => ({ relayUrl: s.relayUrl, phase: s.phase, stranger: s.stranger, me: s.me, room: s.room, peers: s.peers, freePeers: s.freePeers, chats: s.chats, log: s.log }))
  const relayHost = safeHost(s.relayUrl)
  const live = s.phase === 'chatting'
  return (
    <aside className="inspector" aria-label="Network inspector">
      <header>
        <h2>Network</h2>
        <button className="icon-btn" onClick={onClose} aria-label="Close network panel">
          <svg viewBox="0 0 24 24" className="ico"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </header>

      <div className="path" data-live={live}>
        <Node tone="warm" title="You" sub="this tab" />
        <Link label="WebSocket" sub="dht-relay protocol" active={s.phase !== 'offline' && s.phase !== 'idle'} />
        <Node tone="relay" title="Relay" sub={relayHost} />
        <Link label="UDP" sub="HyperDHT" active={s.phase !== 'offline' && s.phase !== 'idle'} />
        <Node tone="cool" title={live ? 'Stranger' : 'Lobby'} sub={live ? short(s.stranger) : `${s.peers} peer${s.peers === 1 ? '' : 's'}`} />
        <div className={`e2e ${live ? 'on' : ''}`}>
          <span>Noise end-to-end, relay sees ciphertext only</span>
        </div>
      </div>

      <dl className="facts">
        <Fact k="Your public key" v={short(s.me, 16)} mono />
        <Fact k="Secret key" v="stays in this tab (non-custodial)" />
        <Fact k="Stranger" v={live ? short(s.stranger, 16) : '—'} mono />
        <Fact k="Room channel" v={live && s.room ? `passersby/chat/v1 · ${s.room.slice(0, 10)}` : '—'} mono />
        <Fact k="Lobby" v={`${s.freePeers} free / ${s.peers} connected`} />
        <Fact k="Strangers met" v={String(s.chats)} />
      </dl>

      <h3>Event trail</h3>
      <ol className="events">
        {s.log.slice().reverse().map((l) => (
          <li key={l.at + l.text} className={l.kind}>
            <time>{new Date(l.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })}</time>
            <span>{l.text}</span>
          </li>
        ))}
      </ol>
    </aside>
  )
}

function Node({ tone, title, sub }: { tone: string; title: string; sub: string }) {
  return (
    <div className={`pnode ${tone}`}>
      <span className="pdot" />
      <div>
        <strong>{title}</strong>
        <small>{sub}</small>
      </div>
    </div>
  )
}

function Link({ label, sub, active }: { label: string; sub: string; active: boolean }) {
  return (
    <div className={`plink ${active ? 'active' : ''}`}>
      <span className="pline"><i /></span>
      <span className="plabel">{label} <small>{sub}</small></span>
    </div>
  )
}

function Fact({ k, v, mono }: { k: string; v: string; mono?: boolean }) {
  return (
    <div className="fact">
      <dt>{k}</dt>
      <dd className={mono ? 'mono' : ''}>{v}</dd>
    </div>
  )
}

function short(k: string | null, n = 8) {
  if (!k) return '—'
  return k.length > n ? `${k.slice(0, n)}…` : k
}

function safeHost(u: string) {
  try { return new URL(u).host } catch { return u }
}
