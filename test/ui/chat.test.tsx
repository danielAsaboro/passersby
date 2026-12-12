import { Profiler, type ReactNode } from 'react'
import { VirtuosoMockContext } from 'react-virtuoso'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { Chat, Thread } from '../../src/ui/Chat.tsx'
import { rawStores, resetForTest, stranger, synthetic } from '../../src/p2p/store.ts'
import { FakeNet } from './fake-net.ts'

let nets: FakeNet[] = []
const net = () => nets[nets.length - 1]

beforeEach(async () => {
  nets = []
  await resetForTest(() => {
    const n = new FakeNet()
    nets.push(n)
    return n
  })
})

// jsdom has no layout, so give the virtualized thread a viewport to fill.
const withViewport = ({ children }: { children: ReactNode }) => (
  <VirtuosoMockContext.Provider value={{ viewportHeight: 600, itemHeight: 40 }}>{children}</VirtuosoMockContext.Provider>
)

async function openChat() {
  const user = userEvent.setup()
  render(<Chat onHome={() => {}} />, { wrapper: withViewport })
  await act(() => stranger.start())
  return user
}

describe('Chat', () => {
  it('shows the lobby while searching', async () => {
    await openChat()
    act(() => { net().emit('update', { peers: 3, free: 2 }) })
    expect(screen.getByRole('heading', { name: 'Looking for someone' })).toBeInTheDocument()
    expect(screen.getByText('2 free of 3 peers in view')).toBeInTheDocument()
    expect(screen.getByLabelText('Your message')).toBeDisabled()
  })

  it('sends a message with Enter and shows both sides of the conversation', async () => {
    const user = await openChat()
    act(() => net().pair())
    const box = screen.getByLabelText('Your message')
    expect(box).toHaveFocus()

    await user.type(box, 'hello there{Enter}')
    expect(net().sent).toEqual(['hello there'])
    expect(box).toHaveValue('')

    act(() => net().hear('hi, who is this?'))
    expect(screen.getByText('hello there')).toBeInTheDocument()
    expect(screen.getByText('hi, who is this?')).toBeInTheDocument()
  })

  it('tells the stranger when you type, and stops after you send', async () => {
    const user = await openChat()
    act(() => net().pair())
    await user.type(screen.getByLabelText('Your message'), 'h')
    expect(net().typing).toEqual([true])
    await user.keyboard('{Enter}')
    expect(net().sent).toEqual(['h'])
  })

  it("shows the stranger's typing dots until their message lands", async () => {
    await openChat()
    act(() => net().pair())
    act(() => { net().emit('typing', true) })
    expect(screen.getByLabelText('Stranger is typing')).toBeInTheDocument()
    act(() => net().hear('ok'))
    expect(screen.queryByLabelText('Stranger is typing')).not.toBeInTheDocument()
  })

  it('announces new messages in the log, but not history that lands in bulk', async () => {
    await openChat()
    await act(() => synthetic.seed(500))
    const log = screen.getByRole('log', { name: 'New messages' })
    expect(log).toBeEmptyDOMElement()
    act(() => net().hear('anyone there?'))
    expect(within(log).getByText('Stranger: anyone there?')).toBeInTheDocument()
    expect(log.children).toHaveLength(1)
  })

  it('renders only the rows near the viewport', async () => {
    await openChat()
    act(() => net().pair())
    await act(() => synthetic.seed(500))
    const rows = screen.getByRole('region', { name: 'Conversation' }).querySelectorAll('.bubble-row')
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.length).toBeLessThan(50)
  })

  it('asks before leaving a chat, then leaves', async () => {
    const user = await openChat()
    act(() => net().pair())
    await user.click(screen.getByRole('button', { name: /^Next/ }))
    expect(net().leaves).toBe(0)
    await user.click(screen.getByRole('button', { name: /Really leave\?/ }))
    expect(net().leaves).toBe(1)
    expect(screen.getByText('You left the chat.')).toBeInTheDocument()
  })

  it('says when the stranger left, and finds someone new', async () => {
    const user = await openChat()
    act(() => net().pair())
    act(() => net().phase('left'))
    expect(screen.getByText('The stranger left.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Find someone new' }))
    expect(net().searches).toBe(1)
    expect(screen.getByRole('heading', { name: 'Looking for someone' })).toBeInTheDocument()
  })

  it('recovers when the relay is unreachable', async () => {
    const user = userEvent.setup()
    render(<Chat onHome={() => {}} />)
    await resetForTest(() => {
      const n = new FakeNet()
      if (nets.length === 0) n.failStart = new Error('relay down')
      nets.push(n)
      return n
    })
    await act(() => stranger.start())
    expect(screen.getByRole('heading', { name: "Can't reach the relay" })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(nets).toHaveLength(2)
    expect(nets[0].destroyed).toBe(true)
    expect(screen.getByRole('heading', { name: 'Looking for someone' })).toBeInTheDocument()
  })
})

describe('Thread rendering', () => {
  it('ignores lobby counts and log lines, and commits twice per message', async () => {
    let renders = 0
    render(
      <Profiler id="thread" onRender={() => { renders++ }}>
        <Thread />
      </Profiler>,
      { wrapper: withViewport }
    )
    await act(() => stranger.start())
    act(() => net().pair())
    const before = renders

    act(() => {
      for (let i = 0; i < 50; i++) {
        net().emit('update', { peers: i, free: i })
        net().emit('log', { kind: 'dht', text: `line ${i}`, at: i })
      }
    })
    expect(rawStores.network.getState().log.length).toBeGreaterThan(40)
    expect(renders).toBe(before)

    // One commit for the new message, one for Virtuoso placing its row.
    act(() => net().hear('one'))
    expect(renders).toBe(before + 2)
    act(() => net().hear('two'))
    expect(renders).toBe(before + 4)
  })
})
