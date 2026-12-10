import { useEffect, useState } from 'react'
import { Landing } from './ui/Landing.tsx'
import { Chat } from './ui/Chat.tsx'
import { stranger } from './p2p/store.ts'

type Route = 'home' | 'chat'
const routeFromHash = (): Route => (location.hash === '#/chat' && localStorage.getItem('pb-agreed') === '1' ? 'chat' : 'home')

export default function App() {
  const [route, setRoute] = useState<Route>(routeFromHash)

  useEffect(() => {
    const onHash = () => setRoute(routeFromHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  useEffect(() => {
    if (route === 'chat') stranger.start()
  }, [route])

  useEffect(() => {
    if (route !== 'home') return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && localStorage.getItem('pb-agreed') === '1' && !(e.target instanceof HTMLButtonElement)) {
        location.hash = '#/chat'
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [route])

  return route === 'chat'
    ? <Chat onHome={() => { location.hash = '' }} />
    : <Landing onStart={() => { location.hash = '#/chat' }} />
}
