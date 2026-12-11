import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// UI tests: the real components and the real Zustand store, in jsdom, with a
// fake network in place of Passersby (see test/ui/fake-net.ts).
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    include: ['test/ui/**/*.test.tsx'],
    setupFiles: ['test/ui/setup.ts']
  }
})
