// Browser stand-in for `hyperdht`. Hyperswarm imports it at module load, but we
// always hand Hyperswarm a relayed DHT and our own key pair, so only the
// static helpers are ever touched. The real module pulls in UDX (native UDP).
import sodium from 'sodium-universal'
import b4a from 'b4a'

export default class DHT {
  constructor () {
    throw new Error('hyperdht is not available in the browser; pass a relayed DHT')
  }

  static keyPair (seed) {
    const publicKey = b4a.alloc(32)
    const secretKey = b4a.alloc(64)
    if (seed) sodium.crypto_sign_seed_keypair(publicKey, secretKey, seed)
    else sodium.crypto_sign_keypair(publicKey, secretKey)
    return { publicKey, secretKey }
  }

  static hash (data) {
    const out = b4a.allocUnsafe(32)
    sodium.crypto_generichash(out, data)
    return out
  }
}
