// ABOUTME: Tests for VaultHowItWorksDialog — opened over a flow modal (the Earn step) it hides that modal from assistive tech
// ABOUTME: while open, and closes from its Close button.

import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { FlowModalOverlay } from '@/design'
import { VaultHowItWorksDialog } from './VaultHowItWorksDialog'

describe('<VaultHowItWorksDialog>', () => {
  it('over a flow modal, hides the modal from assistive tech until it closes', () => {
    const onClose = vi.fn()
    const { rerender } = render(
      <>
        <FlowModalOverlay label="Earn" onClose={() => {}}>
          <button type="button">In the Earn modal</button>
        </FlowModalOverlay>
        <VaultHowItWorksDialog onClose={onClose} />
      </>,
    )
    expect(screen.getByRole('dialog', { name: 'How the shielded vault works' })).toBeInTheDocument()
    expect(screen.getByText('In the Earn modal').closest('[aria-hidden="true"]')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledOnce()

    rerender(
      <FlowModalOverlay label="Earn" onClose={() => {}}>
        <button type="button">In the Earn modal</button>
      </FlowModalOverlay>,
    )
    expect(screen.getByText('In the Earn modal').closest('[aria-hidden="true"]')).toBeNull()
  })
})
