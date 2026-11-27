// ABOUTME: Tests for SendInputStep (amount step) — no chain row, balance portion menu, and Review gated on the amount
// ABOUTME: (over the cap, zero amounts #112), Review firing onContinue, and the disabled CTA's nudge.

import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { SPEND_BALANCE_NOTE } from '@/components/deposit/spendBalance'
import { SendInputStep, type SendInputStepProps } from './SendInputStep'
import type { DisplayFees } from '@/lib/fees/displayFees'

// useGasBalanceWarning hits wagmi's useAccount/useBalance which need a WagmiProvider; these
// tests don't mount one. "No warning" keeps GasBalanceNotice hidden.
vi.mock('@/hooks/useGasBalanceWarning', () => ({
  useGasBalanceWarning: () => ({
    show: false,
    nativeSymbol: 'ETH',
    formattedBalance: null,
  }),
}))

const ZERO_FEES: DisplayFees = {
  protocolFee: 0n,
  gasFee: 0n,
  nativeGas: null,
  totalFee: 0n,
  feeInclusive: false,
}

function setup(extras?: Partial<SendInputStepProps>) {
  const max = extras?.max ?? 5_000_000n
  const props: SendInputStepProps = {
    variant: extras?.variant ?? 'send',
    amountStr: extras?.amountStr ?? '',
    onAmountChange: extras?.onAmountChange ?? vi.fn(),
    max,
    maxInput: extras?.maxInput ?? max,
    displayFees: extras?.displayFees ?? ZERO_FEES,
    feeLoading: false,
    gasChainId: extras?.gasChainId ?? 31337,
    onBack: extras?.onBack ?? vi.fn(),
    onContinue: extras?.onContinue ?? vi.fn(),
    balanceState: extras?.balanceState,
    onSignIn: extras?.onSignIn,
  }
  render(<SendInputStep {...props} />)
  return props
}

describe('<SendInputStep>', () => {
  it('hides the chain row entirely (chosen on the recipient step; not in the mockup)', () => {
    setup()
    // No chain name, no dropdown — the send amount card has no chain row.
    expect(screen.queryByText(/Anvil Hub/)).toBeNull()
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('a portion sets the amount to that fraction of the input cap', () => {
    const props = setup({ maxInput: 5_000_000n, max: 5_000_000n })
    fireEvent.click(screen.getByRole('button', { name: /choose a portion/ }))
    fireEvent.click(screen.getByRole('menuitem', { name: '50% of balance' }))
    expect(props.onAmountChange).toHaveBeenCalledWith('2.5')
  })

  it('gates Review on the amount — too much shows an error and marks Review aria-disabled', () => {
    setup({ amountStr: '10', maxInput: 5_000_000n, max: 5_000_000n })
    expect(screen.getByText('You can send up to 5 USDC — the fee is added on top')).toBeInTheDocument()
    // The incomplete CTA keeps its DOM click (for the nudge) but is aria-disabled.
    expect(screen.getByRole('button', { name: /Review|Input amount/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
  })

  it.each(['0.', '0.00'])('keeps Review disabled for a zero amount ("%s") (#112)', (amountStr) => {
    // WHY: "0." is a valid in-progress input (so sub-1 amounts can be typed), but it parses to 0. A zero-value
    // unshield is rejected by the pool, so Review must stay off rather than plan a spend that can't succeed.
    setup({ amountStr })
    expect(screen.getByRole('button', { name: 'Input amount' })).toHaveAttribute('aria-disabled', 'true')
  })

  it('enables Review + fires onContinue for a valid amount', () => {
    const props = setup({ amountStr: '2' })
    const review = screen.getByRole('button', { name: /Review/ })
    expect(review).not.toBeDisabled()
    fireEvent.click(review)
    expect(props.onContinue).toHaveBeenCalledTimes(1)
  })

  it('tapping the disabled "Input amount" CTA nudges the field (focus) instead of continuing', () => {
    const props = setup({ amountStr: '' })
    const cta = screen.getByRole('button', { name: 'Input amount' })
    fireEvent.click(cta)
    // Routed to onDisabledClick → focuses the amount input, does NOT advance the flow.
    expect(props.onContinue).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Send amount')).toHaveFocus()
  })


  it.each(['loading', 'locked'] as const)('with the balance %s: a note instead of 0, no over-max error, and the button says why', (balanceState) => {
    const props = setup({ amountStr: '3', max: 0n, maxInput: 0n, balanceState, onSignIn: vi.fn() })
    expect(screen.getByText(SPEND_BALANCE_NOTE[balanceState])).toBeInTheDocument()
    expect(screen.queryByRole('alert', { hidden: true })).toBeNull()
    if (balanceState === 'loading') {
      expect(screen.getByRole('button', { name: 'Loading balance…' })).toHaveAttribute('aria-disabled', 'true')
    } else {
      // Locked: signs in and stays on the step — Review comes once the real balance is known.
      fireEvent.click(screen.getByRole('button', { name: 'Sign in to continue' }))
      expect(props.onSignIn).toHaveBeenCalledTimes(1)
      expect(props.onContinue).not.toHaveBeenCalled()
    }
  })
})
