import native from 'sodium-native'
import { createRequire } from 'module'; const shim = createRequire(import.meta.url)('../src/shims/sodium.cjs')
for (let i = 0; i < 50; i++) {
  const pk = Buffer.alloc(32), sk = Buffer.alloc(64)
  native.crypto_sign_keypair(pk, sk)
  const scalar = Buffer.alloc(32); native.randombytes_buf(scalar); scalar[31] &= 127; scalar[31] |= 64; scalar[0] &= 248
  const a = Buffer.alloc(32), b = Buffer.alloc(32)
  native.crypto_scalarmult_ed25519_noclamp(a, scalar, pk)
  shim.crypto_scalarmult_ed25519_noclamp(b, scalar, pk)
  if (!a.equals(b)) { console.log('MISMATCH', i); process.exit(1) }
}
console.log('shim matches libsodium on 50 random keys')
