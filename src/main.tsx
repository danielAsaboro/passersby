import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { synthetic } from './p2p/store.ts'

// Dev and perf builds only: `?seed=10000#/chat` opens an offline chat holding
// that many synthetic messages, and window.__passersbyPerf drives it (npm run perf).
// Both flags are compile-time constants, so a normal build drops this block.
if (import.meta.env.DEV || import.meta.env.VITE_PERF === '1') {
  const n = new URLSearchParams(location.search).get('seed')
  if (n !== null) {
    ;(window as unknown as { __passersbyPerf: typeof synthetic }).__passersbyPerf = synthetic
    await synthetic.seed(Number(n) || 0)
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
