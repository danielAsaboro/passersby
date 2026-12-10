// Browser stand-in for `sodium-native`: sodium-javascript plus the one
// primitive it lacks that Holepunch's Noise handshake needs.
//
// noise-curve-ed (the DH function behind every Hyperswarm connection) calls
// crypto_scalarmult_ed25519_noclamp, which sodium-javascript 0.8 doesn't
// implement. Without it a browser can never finish a non-custodial handshake,
// so we provide it on top of @noble/curves.
const sodium = require('sodium-javascript')
const { ed25519 } = require('@noble/curves/ed25519.js')

const L = ed25519.Point.Fn.ORDER

function leToBigInt (bytes) {
  let n = 0n
  for (let i = bytes.length - 1; i >= 0; i--) n = (n << 8n) | BigInt(bytes[i])
  return n
}

function crypto_scalarmult_ed25519_noclamp (q, n, p) {
  const point = ed25519.Point.fromBytes(Uint8Array.from(p))
  // Valid ed25519 public keys live in the prime-order subgroup, so reducing
  // the scalar mod L gives the same point libsodium computes.
  const s = leToBigInt(n) % L
  if (s === 0n) throw new Error('invalid scalar')
  const out = point.multiply(s)
  if (out.is0() || out.isSmallOrder()) throw new Error('invalid point')
  q.set(out.toBytes())
}

const shim = Object.assign({}, sodium, {
  crypto_scalarmult_ed25519_BYTES: 32,
  crypto_scalarmult_ed25519_SCALARBYTES: 32,
  crypto_scalarmult_ed25519_noclamp
})

module.exports = shim
