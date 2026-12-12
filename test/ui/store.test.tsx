import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import { Chat } from '../../src/ui/Chat.tsx'
import { rawStores, resetForTest, stranger, ui } from '../../src/p2p/store.ts'
import { FakeNet } from './fake-net.ts'

let nets: FakeNet[] = []
const net = () => nets[nets.length - 1]
const { session, network, ui: uiStore } = rawStores

beforeEach(async () => {
  nets = []
  await resetForTest(() => {
    const n = new FakeNet()
    nets.push(n)
    return n
  })
})

describe('store split', () => {
  it('keeps log lines and lobby counts out of the chat session', async () => {
    await stranger.start()
    net().pair()
    let sessionChanges = 0
    const off = session.subscribe(() => { sessionChanges++ })
    for (let i = 0; i < 10; i++) {
      net().emit('log', { kind: 'dht', text: `line ${i}`, at: i })
      net().emit('update', { peers: i, free: i })
    }
    off()
    expect(sessionChanges).toBe(0)
    expect(network.getState()).toMatchObject({ peers: 9, freePeers: 9 })
  })

  it('caps the log at the last 40 lines plus the newest', async () => {
    await stranger.start()
    for (let i = 0; i < 100; i++) net().emit('log', { kind: 'dht', text: `line ${i}`, at: i })
    const log = network.getState().log
    expect(log).toHaveLength(41)
    expect(log[log.length - 1].text).toBe('line 99')
  })

  it('opens one network per tab, even when started twice', async () => {
    await Promise.all([stranger.start(), stranger.start()])
    expect(nets).toHaveLength(1)
  })

  it('says goodbye when the tab closes', async () => {
    await stranger.start()
    window.dispatchEvent(new Event('pagehide'))
    expect(net().destroyed).toBe(true)
  })

  it('records who left: you, or the stranger', async () => {
    await stranger.start()
    net().pair()
    stranger.next()
    expect(session.getState()).toMatchObject({ phase: 'left', leftBy: 'me' })
    stranger.next()
    net().pair()
    net().phase('left')
    expect(session.getState().leftBy).toBe('stranger')
  })

  it('resets every store', async () => {
    await stranger.start()
    net().pair()
    net().emit('update', { peers: 4, free: 1 })
    ui.toggleInspector()
    await resetForTest()
    expect(session.getState()).toMatchObject({ phase: 'idle', stranger: null, messages: [], chats: 0 })
    expect(network.getState()).toEqual({ peers: 0, freePeers: 0, log: [] })
    expect(uiStore.getState().inspectorOpen).toBe(false)
  })
})

describe('inspector pref', () => {
  it('toggles from the header and remembers only that one flag', async () => {
    const user = userEvent.setup()
    render(<Chat onHome={() => {}} />)
    await act(() => stranger.start())
    act(() => net().pair())
    act(() => net().hear('secret words'))

    await user.click(screen.getByRole('button', { name: /Network/ }))
    expect(screen.getByRole('complementary', { name: 'Network inspector' })).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem('pb-ui')!)).toEqual({ state: { inspectorOpen: true }, version: 1 })

    await user.click(screen.getByRole('button', { name: 'Close network panel' }))
    expect(screen.queryByRole('complementary', { name: 'Network inspector' })).not.toBeInTheDocument()
    expect(localStorage.getItem('pb-ui')).not.toContain('secret')
  })

  it('shows lobby counts and log lines in the inspector', async () => {
    ui.toggleInspector()
    render(<StrictMode><Chat onHome={() => {}} /></StrictMode>)
    await act(() => stranger.start())
    act(() => {
      net().emit('update', { peers: 5, free: 2 })
      net().emit('log', { kind: 'dht', text: 'announced on the lobby topic', at: Date.now() })
    })
    expect(screen.getByText('2 free / 5 connected')).toBeInTheDocument()
    expect(screen.getAllByText('announced on the lobby topic').length).toBeGreaterThan(0)
  })
})
