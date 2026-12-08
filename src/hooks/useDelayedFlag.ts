// ABOUTME: useDelayedFlag — true only once `flag` has stayed true for `delayMs`, and false again the moment it drops.
// ABOUTME: For a "working on it" notice that shouldn't flash when the work finishes quickly (the relayer banner's check).

import { useEffect, useState } from 'react'

/**
 * Leading-edge delay for a boolean: `flag` must stay true for `delayMs` before this reports true; it reports false as soon
 * as `flag` is false. Unlike `useDebouncedValue`, a flag that starts out true still waits the delay.
 */
export function useDelayedFlag(flag: boolean, delayMs: number): boolean {
  const [elapsed, setElapsed] = useState(false)
  useEffect(() => {
    if (!flag) {
      setElapsed(false)
      return
    }
    const timer = setTimeout(() => setElapsed(true), delayMs)
    return () => clearTimeout(timer)
  }, [flag, delayMs])
  return flag && elapsed
}
