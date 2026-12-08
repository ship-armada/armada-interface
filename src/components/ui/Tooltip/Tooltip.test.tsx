// ABOUTME: Tests for the app Tooltip's accessibility — the trigger inside is the only Tab stop, and once the tip shows the
// ABOUTME: trigger (not the wrapper) is described by it, so a screen reader reads the tip with the button.

import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { Tooltip } from './Tooltip'

describe('<Tooltip> (app)', () => {
  it('leaves the trigger as the only Tab stop and describes it by the tip once shown', async () => {
    const { container } = render(
      <Tooltip variant="rich" description="Pays the relayer.">
        <button type="button" aria-label="What is this fee?">i</button>
      </Tooltip>,
    )
    const trigger = screen.getByRole('button', { name: 'What is this fee?' })
    expect(container.querySelectorAll('[tabindex]')).toHaveLength(0)
    expect(trigger).not.toHaveAttribute('aria-describedby')
    fireEvent.focus(trigger)
    const tip = await screen.findByRole('tooltip')
    expect(trigger).toHaveAttribute('aria-describedby', tip.id)
    expect(trigger).toHaveAccessibleDescription('Pays the relayer.')
  })
})
