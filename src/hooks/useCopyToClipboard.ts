// ABOUTME: useCopyToClipboard — copy text to the clipboard and expose a short-lived `copied` flag for "Copied" feedback.
// ABOUTME: Opt-in `inGesture` copies inside the tap first (for phones); a refused write leaves `copied` false and resolves false.

import { useCallback, useEffect, useRef, useState } from 'react'

export interface UseCopyToClipboardOptions {
  /**
   * Copy synchronously inside the tap first (a hidden textarea + `execCommand('copy')`), then also try the async
   * Clipboard API. Some phones reject `clipboard.writeText`, and waiting for that rejection drops the user-gesture
   * permission a fallback would need — so the in-tap copy has to come first. Focus goes back where it was afterwards.
   * Off by default; the dashboard's shielded-address copy opts in.
   */
  inGesture?: boolean
}

/** Copies during the tap, before any await can drop the browser's user-gesture permission; restores focus after. */
function copyTextInGesture(text: string): boolean {
  const previousFocus = document.activeElement
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.setAttribute('aria-hidden', 'true')
  area.setAttribute('inputmode', 'none')
  area.style.position = 'fixed'
  area.style.top = '0'
  area.style.left = '0'
  area.style.width = '1px'
  area.style.height = '1px'
  area.style.opacity = '0'
  area.style.pointerEvents = 'none'
  document.body.appendChild(area)
  area.focus()
  area.select()
  area.setSelectionRange(0, area.value.length)
  let copied = false
  try {
    copied = document.execCommand('copy')
  } catch {
    copied = false
  }
  area.remove()
  // Selecting needed focus; hand it back so a keyboard user stays on the control they pressed.
  if (previousFocus instanceof HTMLElement) previousFocus.focus({ preventScroll: true })
  return copied
}

export interface UseCopyToClipboard {
  /** True for `resetMs` after a successful copy. */
  copied: boolean
  /** Copy `text`; resolves true when the clipboard accepted it. */
  copy: (text: string) => Promise<boolean>
}

export function useCopyToClipboard(resetMs = 2000, options: UseCopyToClipboardOptions = {}): UseCopyToClipboard {
  const { inGesture = false } = options
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [])

  const markCopied = useCallback(() => {
    setCopied(true)
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => setCopied(false), resetMs)
  }, [resetMs])

  const copy = useCallback(
    async (text: string) => {
      // The in-tap copy runs before the first await, while the tap's permission still holds.
      const copiedInGesture = inGesture && copyTextInGesture(text)
      if (copiedInGesture) markCopied()
      try {
        await navigator.clipboard.writeText(text)
      } catch {
        if (copiedInGesture) return true
        setCopied(false)
        if (inGesture && timerRef.current) clearTimeout(timerRef.current)
        return false
      }
      if (!copiedInGesture) markCopied()
      return true
    },
    [inGesture, markCopied],
  )

  return { copied, copy }
}
