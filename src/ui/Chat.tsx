import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { stranger, useStranger } from '../p2p/store.ts'
import { Mark } from './Logo.tsx'
import { Inspector } from './Inspector.tsx'

const MAX = 500

export function Chat({ onHome }: { onHome: () => void }) {
  const phase = useStranger((s) => s.phase)
  const [inspector, setInspector] = useState(() => window.innerWidth > 1100)
  const [confirmNext, setConfirmNext] = useState(false)

  const next = () => {
    if (phase === 'chatting' && !confirmNext) {
      setConfirmNext(true)
      return
    }
    setConfirmNext(false)
    stranger.next()
  }

  // Esc is "next", pressed twice while chatting, like the classics.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); next() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  useEffect(() => {
    if (!confirmNext) return
    const t = setTimeout(() => setConfirmNext(false), 2500)
    return () => clearTimeout(t)
  }, [confirmNext])

  useEffect(() => {
    document.title = phase === 'chatting' ? 'Talking to a stranger · Passersby' : 'Passersby'
  }, [phase])

  return (
    <div className={`app ${inspector ? 'with-inspector' : ''}`}>
      <div className="glow glow-warm dim" aria-hidden="true" />
      <div className="glow glow-cool dim" aria-hidden="true" />
      <section className="chat-pane">
        <header className="chat-head">
          <button className="brand-btn" onClick={onHome} aria-label="Passersby home">
            <Mark size={26} />
          </button>
          <Presence />
          <div className="head-actions">
            <button
              className={`icon-btn ${inspector ? 'on' : ''}`}
              onClick={() => setInspector((v) => !v)}
              aria-pressed={inspector}
              title="Show the network"
            >
              <NetIcon />
              <span className="hide-sm">Network</span>
            </button>
            <button
              className={`btn ${confirmNext ? 'btn-danger' : phase === 'chatting' ? 'btn-quiet' : 'btn-primary'}`}
              onClick={next}
              disabled={phase === 'connecting' || phase === 'searching' || phase === 'idle' || phase === 'offline'}
            >
              {confirmNext ? 'Really leave?' : phase === 'chatting' ? 'Next' : 'New stranger'}
              <kbd>esc</kbd>
            </button>
          </div>
        </header>

        <Thread />
        <Footer />
      </section>
      {inspector && <Inspector onClose={() => setInspector(false)} />}
    </div>
  )
}

function Presence() {
  const s = useStranger((s) => ({ phase: s.phase, stranger: s.stranger, peers: s.peers, freePeers: s.freePeers }))
  const label = {
    idle: 'Starting',
    connecting: 'Reaching the relay',
    searching: 'Looking for someone',
    chatting: 'Stranger',
    left: 'Chat ended',
    offline: 'Relay unreachable'
  }[s.phase]
  return (
    <div className="presence">
      <span className="status-dot" data-phase={s.phase} />
      <div>
        <strong>{label}</strong>
        <small>
          {s.phase === 'chatting' && s.stranger ? (
            <>
              <code>{s.stranger.slice(0, 8)}</code> · end-to-end encrypted
            </>
          ) : s.phase === 'searching' ? (
            `${s.freePeers} free of ${s.peers} peer${s.peers === 1 ? '' : 's'} in view`
          ) : s.phase === 'offline' ? (
            'Check your connection'
          ) : (
            'Peer to peer, no chat server'
          )}
        </small>
      </div>
    </div>
  )
}

export function Thread() {
  const s = useStranger((s) => ({ phase: s.phase, messages: s.messages, strangerTyping: s.strangerTyping, pairedAt: s.pairedAt }))
  const ref = useRef<HTMLDivElement>(null)
  const stick = useRef(true)

  useLayoutEffect(() => {
    const el = ref.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [s.messages.length, s.strangerTyping])

  const onScroll = () => {
    const el = ref.current
    if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
  }

  if (s.phase === 'connecting' || s.phase === 'searching' || s.phase === 'idle') return <Searching />
  if (s.phase === 'offline') return <Offline />

  return (
    <div className="thread" ref={ref} onScroll={onScroll} aria-live="polite">
      <div className="thread-inner">
        <div className="met">
          <div className="met-orbs" aria-hidden="true">
            <span className="orb warm" />
            <span className="orb cool" />
          </div>
          <p>
            You're talking to a stranger.
            <br />
            <span>Say hi. Neither of you knows who the other is.</span>
          </p>
          {s.pairedAt && <time>{fmtTime(s.pairedAt)}</time>}
        </div>
        {s.messages.map((m, i) => {
          if (m.from === 'system') return <div key={m.id} className="sys">{m.text}</div>
          const prev = s.messages[i - 1]
          const nextM = s.messages[i + 1]
          const first = !prev || prev.from !== m.from
          const last = !nextM || nextM.from !== m.from
          return (
            <div key={m.id} className={`bubble-row ${m.from} ${first ? 'first' : ''} ${last ? 'last' : ''}`}>
              <div className="bubble" title={fmtTime(m.at)}>{m.text}</div>
            </div>
          )
        })}
        {s.strangerTyping && s.phase === 'chatting' && (
          <div className="bubble-row stranger first last">
            <div className="bubble typing" aria-label="Stranger is typing">
              <i /><i /><i />
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function Searching() {
  const s = useStranger((s) => ({ phase: s.phase, log: s.log }))
  return (
    <div className="searching">
      <div className="radar" aria-hidden="true">
        <span className="ring r1" />
        <span className="ring r2" />
        <span className="ring r3" />
        <span className="orb warm center" />
        <span className="orbit-arm"><span className="orb cool" /></span>
      </div>
      <h2>{s.phase === 'searching' ? 'Looking for someone' : 'Reaching the network'}</h2>
      <p>
        {s.phase === 'searching'
          ? "You'll be connected the moment another person is free. Keep this tab open."
          : 'Opening a line to the relay and handing it your public key, never your secret one.'}
      </p>
      <ol className="trail">
        {s.log.slice(-4).map((l) => (
          <li key={l.at + l.text} className={l.kind}>
            <span className="trail-dot" />
            {l.text}
          </li>
        ))}
      </ol>
    </div>
  )
}

function Offline() {
  return (
    <div className="searching">
      <div className="offline-badge" aria-hidden="true">!</div>
      <h2>Can't reach the relay</h2>
      <p>
        Browsers can't speak UDP, so this page reaches the DHT through a relay. It isn't answering
        right now. Your chat partner, if any, can't hear you either.
      </p>
      <button className="btn btn-primary" onClick={() => stranger.restart()}>Try again</button>
    </div>
  )
}

function Footer() {
  const s = useStranger((s) => ({ phase: s.phase, leftBy: s.leftBy }))
  const [text, setText] = useState('')
  const area = useRef<HTMLTextAreaElement>(null)
  const typingOn = useRef(false)
  const idle = useRef<ReturnType<typeof setTimeout>>(undefined)
  const enabled = s.phase === 'chatting'

  useEffect(() => {
    if (enabled) area.current?.focus()
    else setText('')
  }, [enabled])

  useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = Math.min(el.scrollHeight, 160) + 'px'
  }, [text])

  const setTyping = (on: boolean) => {
    if (typingOn.current === on) return
    typingOn.current = on
    stranger.typing(on)
  }

  const onChange = (v: string) => {
    setText(v.slice(0, MAX))
    setTyping(v.trim().length > 0)
    clearTimeout(idle.current)
    idle.current = setTimeout(() => setTyping(false), 4000)
  }

  const send = () => {
    if (!text.trim()) return
    if (stranger.send(text)) {
      setText('')
      clearTimeout(idle.current)
      typingOn.current = false
    }
  }

  if (s.phase === 'left') {
    return (
      <div className="ended">
        <div>
          <strong>{s.leftBy === 'me' ? 'You left the chat.' : 'The stranger left.'}</strong>
          <span>They're gone for good. No history, no way back.</span>
        </div>
        <button className="btn btn-primary" onClick={() => stranger.next()} autoFocus>
          Find someone new
        </button>
      </div>
    )
  }

  return (
    <form
      className={`composer ${enabled ? '' : 'disabled'}`}
      onSubmit={(e) => { e.preventDefault(); send() }}
    >
      <textarea
        ref={area}
        rows={1}
        value={text}
        disabled={!enabled}
        placeholder={enabled ? 'Say something…' : 'Waiting for a stranger…'}
        aria-label="Your message"
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() }
        }}
      />
      {text.length > MAX - 80 && <span className="count">{MAX - text.length}</span>}
      <button className="send" type="submit" disabled={!enabled || !text.trim()} aria-label="Send">
        <svg viewBox="0 0 24 24"><path d="M5 12h13M13 6l6 6-6 6" /></svg>
      </button>
    </form>
  )
}

function NetIcon() {
  return (
    <svg viewBox="0 0 24 24" className="ico" aria-hidden="true">
      <circle cx="5" cy="12" r="2.2" />
      <circle cx="19" cy="6" r="2.2" />
      <circle cx="19" cy="18" r="2.2" />
      <path d="M7 11l10-4M7 13l10 4" />
    </svg>
  )
}

function fmtTime(t: number) {
  return new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}
