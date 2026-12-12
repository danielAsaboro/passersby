# Passersby

[![ci](https://github.com/danielAsaboro/passersby/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/danielAsaboro/passersby/actions/workflows/ci.yml?query=branch%3Amain)

**Talk to a random stranger, in the browser, peer to peer.** No accounts, no chat server, no history. Your tab finds another tab on Holepunch's distributed hash table, the two pair up without a matchmaker, and every word travels end-to-end encrypted with keys that never leave the page.

**Live:** https://passersby.usereef.xyz (the relay runs on a Mac mini behind a Cloudflare tunnel) · also on Vercel: https://passersby.vercel.app

It's a rebuild of the classic "talk to a stranger" site (queue, typing indicator, Next, "find someone new") on the Holepunch stack, made to run as a plain website rather than a Pear or desktop app.

![Passersby landing page](docs/01-landing.png)

| Looking for someone | Talking | On a phone |
| --- | --- | --- |
| ![Searching](docs/02-searching.png) | ![Chat with the network inspector open](docs/04-chat.png) | ![Mobile](docs/05-chat-mobile.png) |

## What this demonstrates

- **Holepunch in a browser, without giving up end-to-end encryption.** Browsers can't open UDP sockets, so a tab can't be a HyperDHT node. Passersby speaks [`@hyperswarm/dht-relay`](https://github.com/holepunchto/hyperswarm-dht-relay) over a WebSocket to a relay that is one. It runs the relay in **non-custodial** mode: the browser keeps its secret key and runs the Noise handshake itself, so the relay forwards ciphertext and never holds a key. Hyperswarm runs unchanged on top of the relayed DHT.
- **Matchmaking with no coordinator.** Free tabs join a lobby topic that rotates every three minutes, so a closed tab's lingering DHT record stops costing connection attempts within a window or two. While searching, each tab also re-runs the lobby lookup every three seconds and dials anyone new, because Hyperswarm alone only looks again every ~10 minutes and two tabs that open together would miss each other. On each lobby connection both sides open a Protomux channel and say whether they're free. Only the peer with the *lower* public key may propose a room, so two tabs never claim each other at the same time and nobody needs a lock or a server queue. The pair then opens a second Protomux channel scoped to a random room id and chats over it. See [`src/p2p/net.ts`](src/p2p/net.ts).
- **Reading the stack's source to make it work.** Getting a browser through a real handshake took four fixes in the relay and one missing crypto primitive (below). Each one was found by reading the module source, reproduced in a Node test, then fixed.
- **Product UI in React + TypeScript.** Network state lives outside React in a Zustand store, so StrictMode double-mounts never open a second relay socket. Each component subscribes to the slice it draws, so lobby counts and the event trail, which change many times a second while searching, never re-render the message thread. The thread is virtualized and stays smooth at 10,000 messages ([before/after numbers and method](docs/performance.md)). Every state is designed: connecting, searching, chatting, the stranger typing, the stranger leaving, you leaving (Esc twice), relay offline, light and dark. A **Network** panel shows what the tab is actually doing: your key, the stranger's key, the room channel and a live event trail.

## How it works

```
 your tab ──WebSocket──▶ relay (a HyperDHT node) ◀──WebSocket── stranger's tab
     │                         │  UDP                                   │
     │                    HyperDHT network                              │
     └──────── Noise-encrypted stream, end to end (relay sees ciphertext) ┘
               ├─ Protomux "passersby/lobby/v1"           free? / propose / answer
               └─ Protomux "passersby/chat/v1" + room id   text / typing / bye
```

1. **Find each other.** The tab opens a WebSocket to `/relay`, creates a relayed DHT (`custodial: false`) and a Hyperswarm on top, and joins the lobby topic `hash("passersby/lobby/v2/<window>")`, where the window is the current three-minute slot (early in a slot it also looks, without announcing, in the previous one).
2. **Pair.** Every lobby connection gets a `lobby` channel with three messages: `status(free)`, `propose(room)` and `answer(room, ok)`. A free peer proposes to a random free peer whose key is higher than its own; the receiver accepts if it is still free. A proposal times out after 6 seconds.
3. **Talk.** Both sides open a `chat` channel with the room id. Messages are capped at 500 characters. When the chat ends, the stranger's key is skipped for 90 seconds so "Next" doesn't hand you back the same person.
4. **Survive reconnects.** Hyperswarm sometimes swaps a connection (two peers dialing each other at once). If that happens mid-chat, the room moves to the new connection, and you only see "the stranger left" if nothing comes back within 5 seconds.

## Fixes to the Holepunch modules

`@hyperswarm/dht-relay` 0.4.3 is marked experimental, and its browser path no longer worked with current `hyperdht` 6.x. The fixes live in [`patches/`](patches) (applied by `patch-package` on install) and [`src/shims/`](src/shims):

| Problem | Effect | Fix |
| --- | --- | --- |
| Newer `hyperdht` query replies can carry a `null` token or node, which the relay's `fixed32` codec can't encode | Relay crashed on the first announce | Encode zeros for a missing token or node (`lib/codecs.js`) |
| `signAnnounce` destructured `{ peer: relayAddresses }`, but `hyperdht` passes `{ peer: { publicKey, relayAddresses } }` | Non-custodial announces were signed over the wrong bytes, so DHT nodes silently dropped them and nobody could find you | Destructure `{ peer: { relayAddresses } }` (`lib/signee-proxy.js`) |
| A server-side stream error sent `destroy` without `paired: true` | `uint must be positive` thrown inside the relay, taking every chat down | Send `paired: true` with the alias (`lib/server-proxy.js`) |
| A stale or repeated Noise message threw inside `noise-handshake` | The tab crashed | Drop that handshake instead (`lib/handshake.js`) |
| `sodium-javascript` has no `crypto_scalarmult_ed25519_noclamp`, which `noise-curve-ed` needs for every Hyperswarm handshake | A browser could never finish a non-custodial handshake | Shim it on `@noble/curves`, checked against libsodium on random keys (`src/shims/sodium.cjs`, `test/shim-check.mjs`) |
| `HandshakeProxy` kept one reply slot, but `hyperdht` runs parallel `connectThroughNode` calls, so with real latency one resolver overwrote another | `connect` hung ~40s with no error and the pair never formed | A FIFO of pending calls with a 10s timeout, and the browser always replies (an empty payload means failure) (`lib/handshake-proxy.js`, `lib/handshake.js`, `lib/node.js`) |

Also: `Protomux.from()` only caches the mux on `stream.userData` when it's `null`, and relayed streams leave it `undefined`, so every call built a second mux on the same stream ("Invalid open message"). Passersby keeps its own reference.

## Trade-offs, honestly

- **The relay is a trust point for metadata.** It can't read messages, but it sees which WebSocket talks to which, and both IP addresses. One relay is also one place to block. Anyone can run their own, and `?relay=wss://…` points the page at it.
- **No moderation.** There's no report button because there's nobody to report to.
- **Two tabs on the same relay connect through the relay's own DHT node**, so in practice every byte goes via that box. That's what lets browsers behind any NAT meet, and it's also why the relay's bandwidth is the scaling limit.
- `@hyperswarm/dht-relay` is experimental upstream. These patches should go back to it as pull requests.

## Run it

```sh
npm install           # also applies the relay patches
npm run build
npm start             # relay + site on http://localhost:8787, joined to the public HyperDHT
```

Open two windows (or two browsers) at `http://localhost:8787` and they'll find each other.

For offline development there's a private DHT: `npm run dev:relay` (relay on a local testnet) and `npm run dev` (Vite with hot reload, proxying `/relay`).

### Tests

```sh
npm test
```

`npm run test:ui` (Vitest, Testing Library, jsdom) drives the real components and store with a fake network: the lobby, sending with Enter, typing indicators both ways, the two-step Next, the stranger leaving, recovering from an unreachable relay, and a render-count test that fails if the thread re-renders on lobby or log updates.

`npm run test:p2p` runs three peers through a relay on a local testnet: pairing, typing, messages both ways, leaving, re-pairing with someone new, and not being handed back the stranger you just left. It runs twice, once with `sodium-native` and once with the browser's crypto (`sodium-javascript` plus the shim), and checks the shim against libsodium. `RELAY=wss://…/relay npm run test:remote` runs two peers against a deployed relay.

### Deploy

One Node process serves the site and the relay. The host needs outbound UDP (for HyperDHT) and WebSockets. There's a `Dockerfile` and a `render.yaml` for Render; Fly.io or any small VPS works the same way.

## Stack

React 19, TypeScript, Vite · Hyperswarm 4, HyperDHT 6, Protomux, compact-encoding, hypercore-crypto · @hyperswarm/dht-relay (patched) · Instrument Serif, Inter, JetBrains Mono

MIT
