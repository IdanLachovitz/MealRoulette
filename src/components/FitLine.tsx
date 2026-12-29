import { useLayoutEffect, useRef } from 'react'

/**
 * One line of text that is always shown whole: when it's wider than its room,
 * the letters get smaller instead of wrapping or ending in "…". The size it
 * starts from is the class's own, so a short text looks as it always did.
 * The class should fix the line's height, so what's under it doesn't move.
 */
export function FitLine({
  text,
  className = '',
  as: Tag = 'p',
}: {
  text: string
  className?: string
  /** 'span' where it sits inside a paragraph; its class then makes it a block. */
  as?: 'p' | 'h2' | 'span'
}) {
  const ref = useRef<HTMLParagraphElement & HTMLHeadingElement>(null)
  useLayoutEffect(() => {
    const line = ref.current
    const inner = line?.firstElementChild as HTMLElement | null
    if (!line || !inner) return
    const fit = () => {
      inner.style.fontSize = ''
      const room = line.clientWidth
      const width = inner.getBoundingClientRect().width
      if (!room || width <= room) return
      const size = parseFloat(getComputedStyle(inner).fontSize)
      // Rounded down to a tenth, so rounding never leaves it a hair too wide.
      inner.style.fontSize = `${Math.floor(((size * room) / width) * 10) / 10}px`
    }
    fit()
    // Again when the room changes, and once the real font has replaced the
    // fallback one the first measure may have been taken in.
    const observer = new ResizeObserver(fit)
    observer.observe(line)
    let gone = false
    void document.fonts?.ready.then(() => {
      if (!gone) fit()
    })
    return () => {
      gone = true
      observer.disconnect()
    }
  }, [text])
  return (
    <Tag ref={ref} className={`fit-line ${className}`}>
      <span>{text}</span>
    </Tag>
  )
}
