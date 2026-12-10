// Two lamp glows that overlap for a moment: you (warm) and a stranger (cool).
export function Mark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" className="mark">
      <defs>
        <radialGradient id="pb-warm" cx="35%" cy="40%" r="65%">
          <stop offset="0" stopColor="#FFD9A0" />
          <stop offset="1" stopColor="#FF9F43" />
        </radialGradient>
        <radialGradient id="pb-cool" cx="65%" cy="60%" r="65%">
          <stop offset="0" stopColor="#C9D3FF" />
          <stop offset="1" stopColor="#7C8CFF" />
        </radialGradient>
        <clipPath id="pb-lens">
          <circle cx="12" cy="16" r="9" />
        </clipPath>
      </defs>
      <circle cx="12" cy="16" r="9" fill="url(#pb-warm)" />
      <circle cx="20" cy="16" r="9" fill="url(#pb-cool)" />
      <circle cx="20" cy="16" r="9" fill="#FFF6E9" clipPath="url(#pb-lens)" />
    </svg>
  )
}

export function Wordmark() {
  return (
    <span className="wordmark">
      <Mark />
      <span>Passersby</span>
    </span>
  )
}
