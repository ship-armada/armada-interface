// ABOUTME: Tests for useBodyScrollLock — the page stays pinned where it was through overlapping overlays, and is restored (and
// ABOUTME: scrolled back) only once the last one closes, whatever order they close in.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render } from '@testing-library/react'
import { useBodyScrollLock } from './useBodyScrollLock'

function Lock() {
  useBodyScrollLock(true)
  return null
}

function setScrollY(y: number) {
  Object.defineProperty(window, 'scrollY', { value: y, configurable: true })
}

describe('useBodyScrollLock', () => {
  let scrollTo: ReturnType<typeof vi.spyOn>
  beforeEach(() => {
    scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    document.body.removeAttribute('style')
    document.documentElement.removeAttribute('style')
  })
  afterEach(() => {
    scrollTo.mockRestore()
    setScrollY(0)
  })

  it('keeps the first pin through a nested overlay, and restores only after the last closes — in either order', () => {
    for (const outerFirst of [true, false]) {
      setScrollY(500)
      const outer = render(<Lock />)
      expect(document.body.style.position).toBe('fixed')
      expect(document.body.style.top).toBe('-500px')

      // A pinned body leaves window.scrollY at 0; the nested lock must not re-pin there (the page would jump to the top).
      setScrollY(0)
      const inner = render(<Lock />)
      expect(document.body.style.top).toBe('-500px')

      const [first, last] = outerFirst ? [outer, inner] : [inner, outer]
      first.unmount()
      expect(document.body.style.position).toBe('fixed')
      last.unmount()
      expect(document.body.style.position).toBe('')
      expect(document.body.style.top).toBe('')
      expect(document.body.style.overflow).toBe('')
      expect(document.documentElement.style.overflow).toBe('')
      expect(scrollTo).toHaveBeenLastCalledWith(0, 500)
    }
  })
})
