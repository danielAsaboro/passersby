import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { nodePolyfills } from 'vite-plugin-node-polyfills'
import { fileURLToPath } from 'node:url'

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url))

// The Holepunch modules are written for Node/Bare. In the browser they need
// Buffer, process and events; sodium-universal already ships a pure-JS build.
export default defineConfig({
  plugins: [
    react(),
    nodePolyfills({ include: ['buffer', 'process', 'events', 'stream', 'util'], globals: { Buffer: true, process: true, global: true } })
  ],
  resolve: {
    alias: [
      // sodium-javascript, plus the ed25519 primitive Noise needs (see the shim)
      { find: /^sodium-native$/, replacement: here('./src/shims/sodium.cjs') },
      // Hyperswarm imports hyperdht; the browser gets the relayed DHT instead
      { find: /^hyperdht$/, replacement: here('./src/shims/hyperdht.js') }
    ]
  },
  server: {
    proxy: { '/relay': { target: 'ws://127.0.0.1:8787', ws: true }, '/health': 'http://127.0.0.1:8787' }
  }
})
