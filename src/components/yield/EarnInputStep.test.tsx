// ABOUTME: Tests for EarnInputStep — tab switching, amount validation against tab-specific maxInput, APY copy in each rate state,
// ABOUTME: the How it works dialog (naming the vault fee), and the deposit's estimated yearly yield.

import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { EarnInputStep, type EarnTab } from './EarnInputStep'
import { SPEND_BALANCE_NOTE, type SpendBalanceState } from '@/components/deposit/spendBalance'
import type { YieldRate } from '@/hooks/useYieldRate'
import type { DisplayFees } from '@/lib/fees/displayFees'

// useGasBalanceWarning hits wagmi's useAccount/useBalance which need a WagmiProvider; these
// tests don't mount one.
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

function setup(extras?: {
  tab?: EarnTab
  amountStr?: string
  max?: bigint
  rate?: YieldRate | null
  balanceState?: SpendBalanceState
  onSignIn?: () => void
}) {
  const max = extras?.max ?? 5_000_000n
  const props = {
    tab: extras?.tab ?? 'add' as EarnTab,
    onTabChange: vi.fn(),
    amountStr: extras?.amountStr ?? '',
    onAmountChange: vi.fn(),
    max,
    maxInput: max,
    displayFees: ZERO_FEES,
    feeLoading: false,
    gasChainId: 31337,
    rate: extras?.rate ?? null as YieldRate | null,
    onCancel: vi.fn(),
    onContinue: vi.fn(),
    balanceState: extras?.balanceState,
    onSignIn: extras?.onSignIn,
  }
  render(<EarnInputStep {...props} />)
  return props
}

const RATE: YieldRate = { rate: 1_000_000n, apyBps: 420n, yieldFeeBps: 1_000n, fetchedAt: 0 }

describe('<EarnInputStep> yield clarity (package 15)', () => {
  it('How it works names the vault fee on earnings (12C)', () => {
    setup({ rate: RATE })
    fireEvent.click(screen.getByRole('button', { name: 'How the shielded vault works' }))
    expect(screen.getByRole('dialog', { name: 'How the shielded vault works' })).toHaveTextContent(
      'keeps 10% of what you earn',
    )
  })

  it('a deposit shows what it would earn in a year at today\'s rate (12E)', () => {
    setup({ rate: RATE, amountStr: '100' })
    expect(screen.getByRole('button', { name: 'Est. yearly yield, 4.20 USDC' })).toBeInTheDocument()
  })

  it('no yearly yield on a withdrawal, without an amount, or before the rate loads', () => {
    setup({ rate: RATE, amountStr: '100', tab: 'withdraw' })
    expect(screen.queryByRole('button', { name: /Est\. yearly yield/ })).toBeNull()
  })

  it('no yearly yield without an amount or a rate', () => {
    setup({ rate: RATE, amountStr: '' })
    expect(screen.queryByRole('button', { name: /Est\. yearly yield/ })).toBeNull()
  })

  it('"How it works" opens a dialog naming the source, the fee and the risks (12F)', () => {
    setup({ rate: RATE })
    fireEvent.click(screen.getByRole('button', { name: 'How the shielded vault works' }))
    const dialog = screen.getByRole('dialog', { name: 'How the shielded vault works' })
    expect(dialog).toHaveTextContent(/lends your USDC on Aave/)
    expect(dialog).toHaveTextContent(/keeps 10% of what you earn/)
    expect(dialog).toHaveTextContent(/Risks/)
  })
})

describe('<EarnInputStep>', () => {
  it('hides the chain row (the vault has no chain selection)', () => {
    setup()
    expect(screen.queryByText(/Anvil Hub/)).toBeNull()
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('shows the APY banner on the Add tab', () => {
    setup({ tab: 'add', rate: { rate: 1_000_000n, apyBps: 450n, fetchedAt: 0 } })
    expect(screen.getByText('Earn ~4.50% APY')).toBeInTheDocument()
  })

  it('shows the APY banner on the Withdraw tab too (matches the mockup)', () => {
    setup({ tab: 'withdraw', rate: { rate: 1_000_000n, apyBps: 450n, fetchedAt: 0 } })
    expect(screen.getByText('Earn ~4.50% APY')).toBeInTheDocument()
  })

  it('uses the vault-deposit aria-label when tab=add', () => {
    setup({ tab: 'add' })
    expect(screen.getByLabelText('Shielded vault deposit amount')).toBeInTheDocument()
  })

  it('uses the vault-withdraw aria-label when tab=withdraw', () => {
    setup({ tab: 'withdraw' })
    expect(screen.getByLabelText('Shielded vault withdrawal amount')).toBeInTheDocument()
  })

  it('shows the syncing APY headline when rate is null', () => {
    setup({ rate: null })
    expect(screen.getByText('Estimating vault APY…')).toBeInTheDocument()
  })

  it('shows the no-yield APY headline when the pool currently pays no yield', () => {
    setup({ rate: { rate: 1_000_000n, apyBps: 0n, fetchedAt: 0 } })
    expect(screen.getByText('Vault currently pays no yield')).toBeInTheDocument()
  })

  it('disables Review when amount exceeds maxInput', async () => {
    setup({ max: 1_000_000n, amountStr: '5' })
    // The incomplete CTA keeps its DOM click (for the nudge) but is aria-disabled.
    expect(screen.getByRole('button', { name: /Review|Input amount/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    expect(await screen.findByRole('alert')).toHaveTextContent('You can add up to 1 USDC — the fee is added on top')
  })

  it('shows the withdraw-specific over-max error when tab=withdraw', async () => {
    setup({ tab: 'withdraw', max: 1_000_000n, amountStr: '5' })
    // A withdrawal's fee is taken from the proceeds, so the limit stands alone.
    expect(await screen.findByRole('alert')).toHaveTextContent(/^You can withdraw up to 1 USDC$/)
  })

  it.each(['0.', '0.00'])('keeps Review disabled for a zero amount ("%s") (#112)', (amountStr) => {
    // WHY: "0." parses to 0; a zero-value vault deposit is a zero-value unshield, which the pool rejects.
    setup({ max: 5_000_000n, amountStr })
    expect(screen.getByRole('button', { name: 'Input amount' })).toHaveAttribute('aria-disabled', 'true')
  })

  it('enables Review when amount is positive and within maxInput', () => {
    setup({ max: 5_000_000n, amountStr: '3' })
    expect(screen.getByRole('button', { name: /Review/ })).not.toBeDisabled()
  })

  it('fires onTabChange when a tab is clicked', () => {
    const props = setup()
    fireEvent.click(screen.getByRole('tab', { name: 'Withdraw' }))
    expect(props.onTabChange).toHaveBeenCalledWith('withdraw')
  })

  it('disables Review and surfaces the reason in the amount-field tooltip when continueBlockedReason is set', async () => {
    // WHY: the withdraw fee is skimmed from the redeemed proceeds, so the modal gates submit when the
    // withdrawal amount doesn't exceed its own fee (a redeem can't pay a fee larger than its proceeds).
    render(
      <EarnInputStep
        tab="withdraw"
        onTabChange={vi.fn()}
        amountStr="0.4"
        onAmountChange={vi.fn()}
        max={5_000_000n}
        maxInput={5_000_000n}
        displayFees={ZERO_FEES}
        feeLoading={false}
        gasChainId={31337}
        rate={null}
        continueBlockedReason="Withdrawal is smaller than the 0.50 fee — withdraw more"
        onCancel={vi.fn()}
        onContinue={vi.fn()}
      />,
    )
    expect(screen.getByRole('button', { name: /Review|Input amount/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(/smaller than the 0\.50 fee/)
  })

  it('tapping the disabled "Input amount" CTA nudges the field (focus) instead of continuing', () => {
    const props = setup({ tab: 'add', amountStr: '' })
    const cta = screen.getByRole('button', { name: 'Input amount' })
    fireEvent.click(cta)
    expect(props.onContinue).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Shielded vault deposit amount')).toHaveFocus()
  })

  it('locked: a note instead of 0, and the button signs in without an over-max error (parity with Send)', () => {
    const props = setup({ amountStr: '3', max: 0n, balanceState: 'locked', onSignIn: vi.fn() })
    expect(screen.getByText(SPEND_BALANCE_NOTE.locked)).toBeInTheDocument()
    expect(screen.queryByRole('alert', { hidden: true })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Sign in to continue' }))
    expect(props.onSignIn).toHaveBeenCalledTimes(1)
    expect(props.onContinue).not.toHaveBeenCalled()
  })
})
