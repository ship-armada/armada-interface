// ABOUTME: Tests for the design Tooltip's accessibility — once the tip shows, the trigger (not the wrapper) is described by it,
// ABOUTME: merged with any description the trigger already had.

import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import Tooltip from './Tooltip'

const originalMatchMedia = window.matchMedia
afterEach(() => {
  window.matchMedia = originalMatchMedia
})

describe('<Tooltip> (design)', () => {
  it('describes the focused trigger by the tip, keeping its own description', async () => {
    // A fine pointer, so focus shows the tip (a touch device opens it on tap instead).
    window.matchMedia = ((query: string) =>
      ({ matches: query.includes('hover'), media: query, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList) as typeof window.matchMedia
    render(
      <>
        <p id="own">Your address.</p>
        <Tooltip variant="centered" content="Click to copy.">
          <button type="button" aria-describedby="own">0zk1…</button>
        </Tooltip>
      </>,
    )
    const trigger = screen.getByRole('button')
    fireEvent.focus(trigger)
    const tip = await screen.findByRole('tooltip', { hidden: true })
    expect(trigger).toHaveAttribute('aria-describedby', `own ${tip.id}`)
  })
})
