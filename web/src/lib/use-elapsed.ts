import { useEffect, useState } from "react"

/** "1:05": the time from `iso` (a server timestamp; one without an offset is UTC) to `now`. */
export function elapsed(iso: string, now: number): string {
  const start = Date.parse(/[zZ]|[+-]\d\d:\d\d$/.test(iso) ? iso : `${iso}Z`)
  const s = Math.max(0, Math.floor((now - start) / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`
}

/** The time since `iso` as "1:05", ticking every second; "" without one. */
export function useElapsed(iso: string | undefined): string {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  return iso ? elapsed(iso, now) : ""
}
