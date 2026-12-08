// ABOUTME: Tests for EarnReviewSummary — per-tab mode/amount labels, APY row, fee "—" placeholder, and the per-tab net total row.
// ABOUTME: The total row echoes the caller's netLabel/netAmount (deposit debit vs withdraw net gain), never a blind amount + fee.

import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { EarnReviewSummary } from './EarnReviewSummary'
import type { YieldRate } from '@/hooks/useYieldRate'

const RATE: YieldRate = { rate: 1_000_000_000_000_000_000n, apyBps: 450n, fetchedAt: 0 }

describe('<EarnReviewSummary>', () => {
  it('add tab: Mode "Add to vault", "Your deposit", and the deposit-debit total', () => {
    render(
      <EarnReviewSummary
        tab="add"
        amount={100_000_000n}
        rate={RATE}
        fee={1_000_000n}
        netAmount={101_000_000n}
        netLabel="Total deducted from balance"
      />,
    )
    expect(screen.getByText('Add to vault')).toBeInTheDocument()
    expect(screen.getByText('Your deposit')).toBeInTheDocument()
    expect(screen.getByText('~4.50%')).toBeInTheDocument()
    expect(screen.getByText('Total deducted from balance')).toBeInTheDocument()
    expect(screen.getByText('101.00 USDC')).toBeInTheDocument()
    // Vault moves are private — the notice shows the add-tab copy.
    expect(screen.getByText('Shielded transfer.')).toBeInTheDocument()
    expect(screen.getByText("You are sending to Armada's shielded vault")).toBeInTheDocument()
  })

  it('withdraw tab: Mode "Withdraw from shielded vault", "Your withdrawal", and the net-of-fee received total', () => {
    // The broadcaster fee is skimmed from the redeemed proceeds, so the net into private balance is
    // amount − fee (50 − 0.50 = 49.50), not the full withdrawal.
    render(
      <EarnReviewSummary
        tab="withdraw"
        amount={50_000_000n}
        rate={RATE}
        fee={500_000n}
        netAmount={49_500_000n}
        netLabel="You'll receive into private balance"
      />,
    )
    expect(screen.getByText('Withdraw from shielded vault')).toBeInTheDocument()
    expect(screen.getByText('Your withdrawal')).toBeInTheDocument()
    expect(screen.getByText("You'll receive into private balance")).toBeInTheDocument()
    expect(screen.getByText('49.50 USDC')).toBeInTheDocument()
    expect(screen.getByText('You are withdrawing to your shielded address')).toBeInTheDocument()
  })

  it('marks the net total as an estimate (≈ + caption) when estimated (withdraw review)', () => {
    const { container, getByText } = render(
      <EarnReviewSummary
        tab="withdraw"
        amount={50_000_000n}
        rate={RATE}
        fee={500_000n}
        netAmount={49_500_000n}
        netLabel="You'll receive into private balance"
        estimated
      />,
    )
    expect(container.textContent).toContain('≈ 49.50 USDC')
    expect(getByText(/the final amount depends on the vault rate at execution/i)).toBeInTheDocument()
  })

  it('renders the exact net total (no ≈, no caption) when not estimated', () => {
    const { container, queryByText } = render(
      <EarnReviewSummary
        tab="withdraw"
        amount={50_000_000n}
        rate={RATE}
        fee={500_000n}
        netAmount={49_500_000n}
        netLabel="Received into private balance"
      />,
    )
    expect(container.textContent).not.toContain('≈')
    expect(queryByText(/depends on the vault rate/i)).toBeNull()
  })

  it('renders "—" for the fee before a quote loads (fee=null)', () => {
    render(
      <EarnReviewSummary
        tab="add"
        amount={100_000_000n}
        rate={RATE}
        fee={null}
        netAmount={100_000_000n}
        netLabel="Total deducted from balance"
      />,
    )
    expect(screen.getByText('—')).toBeInTheDocument()
  })

  it('shows the syncing APY copy when rate is null', () => {
    render(
      <EarnReviewSummary
        tab="add"
        amount={100_000_000n}
        rate={null}
        fee={0n}
        netAmount={100_000_000n}
        netLabel="Total deducted from balance"
      />,
    )
    expect(screen.getByText('syncing…')).toBeInTheDocument()
  })

  it('adds a "Date and time" row when confirmedAt is set', () => {
    render(
      <EarnReviewSummary
        tab="add"
        amount={100_000_000n}
        rate={RATE}
        fee={0n}
        netAmount={100_000_000n}
        netLabel="Total deducted from balance"
        confirmedAt={1_700_000_000_000}
      />,
    )
    expect(screen.getByText('Date and time')).toBeInTheDocument()
    // The confirmation view carries the date row instead of the privacy notice.
    expect(screen.queryByText('Shielded transfer.')).not.toBeInTheDocument()
  })

  it('explains the fee: the relayer\'s, which includes the network gas (5A)', async () => {
    render(<EarnReviewSummary tab="add" amount={100_000_000n} rate={RATE} fee={1_000_000n} netAmount={101_000_000n} netLabel="Total deducted from balance" />)
    fireEvent.mouseEnter(screen.getAllByRole('button', { name: 'What is this fee?' })[0]!.parentElement as HTMLElement)
    expect(await screen.findByRole('tooltip')).toHaveTextContent('network gas included')
  })
})
