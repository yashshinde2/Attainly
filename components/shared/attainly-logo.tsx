export function AttainlyLogo({
  size = 'md',
  showWordmark = true,
  wordmarkClassName = '',
}: {
  size?: 'sm' | 'md' | 'lg'
  showWordmark?: boolean
  wordmarkClassName?: string
}) {
  const dims =
    size === 'sm'
      ? { w: 28, h: 27, text: 'text-[20px]' }
      : size === 'lg'
        ? { w: 38, h: 37, text: 'text-[28px]' }
        : { w: 32, h: 31, text: 'text-[24px]' }

  return (
    <span className={`inline-flex shrink-0 items-center gap-2.5 font-bold tracking-[-0.04em] text-foreground ${dims.text}`}>
      <svg width={dims.w} height={dims.h} viewBox="0 0 36 34" aria-hidden="true" className="shrink-0">
        <path fill="#ff5b33" d="M0 31 15 3Q18 -2 21 3L36 31H25L18 16 10 31Z" />
        <path fill="#ce391a" d="m18 16 7 15H10Z" />
        <path fill="#ffffff" d="M10 31h15l-11-7Z" />
      </svg>
      {showWordmark && <span className={wordmarkClassName}>Attainly</span>}
    </span>
  )
}
