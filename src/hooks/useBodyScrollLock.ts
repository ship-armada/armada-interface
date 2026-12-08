// ABOUTME: Hook that prevents background scroll while overlays, sheets, or panels are open.
// ABOUTME: Counted across overlays: the first lock pins the page, the last release restores it and scrolls back.
import { useEffect } from 'react'

/** The page's styles and scroll position from before the first lock, restored by the last release. */
interface SavedPage {
  scrollY: number
  bodyOverflow: string
  bodyPosition: string
  bodyTop: string
  bodyLeft: string
  bodyRight: string
  bodyWidth: string
  htmlOverflow: string
}

// Overlays stack (a receipt over the activity panel, the vault dialog over the Earn modal) and can close in any order, so
// the lock is shared: only the first acquire pins and only the last release restores. Per-lock save/restore read the
// already-pinned page (scrollY 0, jumping the page behind to the top) and, released out of order, left it pinned.
let lockCount = 0
let saved: SavedPage | null = null

function acquire(): void {
  lockCount += 1
  if (lockCount > 1) return

  const { body, documentElement: html } = document
  const scrollY = window.scrollY
  saved = {
    scrollY,
    bodyOverflow: body.style.overflow,
    bodyPosition: body.style.position,
    bodyTop: body.style.top,
    bodyLeft: body.style.left,
    bodyRight: body.style.right,
    bodyWidth: body.style.width,
    htmlOverflow: html.style.overflow,
  }

  // overflow:hidden is not enough on a phone: the page keeps moving under a sheet.
  // Pin the body at the current scroll position until the last overlay closes.
  body.style.overflow = 'hidden'
  body.style.position = 'fixed'
  body.style.top = `-${scrollY}px`
  body.style.left = '0'
  body.style.right = '0'
  body.style.width = '100%'
  html.style.overflow = 'hidden'
}

function release(): void {
  lockCount = Math.max(0, lockCount - 1)
  if (lockCount > 0 || saved === null) return

  const { body, documentElement: html } = document
  const page = saved
  saved = null
  body.style.overflow = page.bodyOverflow
  body.style.position = page.bodyPosition
  body.style.top = page.bodyTop
  body.style.left = page.bodyLeft
  body.style.right = page.bodyRight
  body.style.width = page.bodyWidth
  html.style.overflow = page.htmlOverflow
  window.scrollTo(0, page.scrollY)
}

/** Prevent background scroll while overlays, sheets, or panels are open. */
export function useBodyScrollLock(locked: boolean) {
  useEffect(() => {
    if (!locked) return
    acquire()
    return release
  }, [locked])
}
