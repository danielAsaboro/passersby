import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

// The UI never needs the real Holepunch modules: the store gets a FakeNet.
vi.mock('../../src/p2p/net.ts', () => ({ Passersby: class {} }))

afterEach(() => cleanup())
