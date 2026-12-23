import { useEffect, useState } from 'react'
import { toISODate } from '../engine/dates'

/**
 * Today's date, kept true while the app stays open. An installed app is mostly
 * left open and brought back, so a date read once would still say yesterday the
 * next morning, with yesterday's dish on the screen.
 */
export function useToday(): string {
  const [today, setToday] = useState(() => toISODate(new Date()))
  useEffect(() => {
    const check = () => setToday(toISODate(new Date()))
    const timer = window.setInterval(check, 60_000)
    document.addEventListener('visibilitychange', check)
    window.addEventListener('focus', check)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('focus', check)
    }
  }, [])
  return today
}
