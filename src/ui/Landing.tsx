import { useState } from 'react'
import { Mark, Wordmark } from './Logo.tsx'

export function Landing({ onStart }: { onStart: () => void }) {
  const [agreed, setAgreed] = useState(() => localStorage.getItem('pb-agreed') === '1')

  const start = () => {
    if (!agreed) return
    localStorage.setItem('pb-agreed', '1')
    onStart()
  }

  return (
    <div className="landing">
      <div className="glow glow-warm" aria-hidden="true" />
      <div className="glow glow-cool" aria-hidden="true" />

      <header className="landing-head">
        <Wordmark />
        <a className="ghost-link" href="https://github.com/danielAsaboro/passersby" target="_blank" rel="noreferrer">
          Source
        </a>
      </header>

      <main className="hero">
        <div className="hero-copy">
        <p className="eyebrow">
          <span className="dot-live" /> Anonymous, one to one, peer to peer
        </p>
        <h1>
          Say hello to someone
          <br />
          <em>you'll never meet again.</em>
        </h1>
        <p className="lede">
          Passersby pairs you with a random stranger for a text chat. There are no accounts and no
          chat server. Your browser finds theirs over Holepunch's distributed hash table, and every
          word is end-to-end encrypted with keys that never leave the tab.
        </p>

        <div className="start-card">
          <label className="check">
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
            <span className="box" aria-hidden="true">
              <svg viewBox="0 0 16 16"><path d="M3.5 8.5l3 3 6-7" /></svg>
            </span>
            <span>
              I'm 18 or older, and I'll be kind. Strangers are real people.
            </span>
          </label>
          <button className="btn btn-primary btn-lg" disabled={!agreed} onClick={start}>
            Start talking
            <kbd>↵</kbd>
          </button>
        </div>
        </div>
        <Preview />
      </main>

      <section className="how" aria-label="How it works">
        <Step n="01" title="Find each other">
          Every free tab announces itself on one Hyperswarm topic. The browser reaches the DHT through a
          small WebSocket relay, because browsers can't send UDP.
        </Step>
        <Step n="02" title="Pair without a matchmaker">
          Peers tell each other if they're free. The one with the lower public key proposes a room, so
          two tabs never claim each other at once. No server decides who meets whom.
        </Step>
        <Step n="03" title="Talk, then vanish">
          The chat runs on its own Protomux channel inside a Noise-encrypted stream. Nothing is stored.
          Close the tab and the stranger, the keys and the room are gone.
        </Step>
      </section>

      <footer className="landing-foot">
        <Mark size={16} />
        <span>Built on Hyperswarm, HyperDHT, Protomux and @hyperswarm/dht-relay.</span>
      </footer>
    </div>
  )
}

// A still of the product, built from the real chat styles.
function Preview() {
  return (
    <div className="preview" aria-hidden="true">
      <div className="preview-card">
        <div className="preview-head">
          <span className="status-dot" data-phase="chatting" />
          <div>
            <strong>Stranger</strong>
            <small><code>7c1e09ab</code> · end-to-end encrypted</small>
          </div>
        </div>
        <div className="preview-body">
          <div className="bubble-row stranger first last"><div className="bubble">hey, is anyone actually there?</div></div>
          <div className="bubble-row me first"><div className="bubble">hi! yes, real person</div></div>
          <div className="bubble-row me last"><div className="bubble">no server in between us either</div></div>
          <div className="bubble-row stranger first last"><div className="bubble typing"><i /><i /><i /></div></div>
        </div>
      </div>
      <div className="preview-chip chip-a"><span className="pdot warm" /> Noise XX handshake</div>
      <div className="preview-chip chip-b"><span className="pdot cool" /> Protomux · passersby/chat/v1</div>
    </div>
  )
}

function Step({ n, title, children }: { n: string; title: string; children: React.ReactNode }) {
  return (
    <article className="step">
      <span className="step-n">{n}</span>
      <h3>{title}</h3>
      <p>{children}</p>
    </article>
  )
}
