// ABOUTME: Tests for DepositReviewSummary — the estimated (cross-chain) affordance on the "You'll receive" total (`≈` + a caption,
// ABOUTME: since a cross-chain shield's final amount depends on the CCTP fee at delivery), the gas row, and the copyable addresses.

import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { DepositReviewSummary } from './DepositReviewSummary'

describe('<DepositReviewSummary>', () => {
  it('renders the exact total (no ≈, no caption) for a same-chain deposit', () => {
    const { container, queryByText } = render(
      <DepositReviewSummary fromChainId={31337} amount={3_000_000n} fee={25_651n} netAmount={2_974_349n} />,
    )
    expect(container.textContent).toContain('2.974349 USDC')
    expect(container.textContent).not.toContain('≈')
    expect(queryByText(/depends on the CCTP fee/i)).toBeNull()
  })

  it('marks the total as an estimate (≈ + caption) when estimated', () => {
    const { container, getByText } = render(
      <DepositReviewSummary
        fromChainId={84532}
        amount={3_000_000n}
        fee={25_651n}
        netAmount={2_974_349n}
        estimated
      />,
    )
    expect(container.textContent).toContain('≈ 2.974349 USDC')
    expect(getByText(/the final amount depends on the CCTP fee charged at delivery/i)).toBeInTheDocument()
  })

  const nativeGas = { wei: 1_234_560_000_000_000n, symbol: 'ETH', formatted: '0.00123456' }

  it('renders a "Network gas" row (~ETH) on the direct path when nativeGas is provided', () => {
    const { getByText } = render(
      <DepositReviewSummary
        fromChainId={31337}
        amount={3_000_000n}
        fee={0n}
        netAmount={3_000_000n}
        nativeGas={nativeGas}
      />,
    )
    expect(getByText('Network gas')).toBeInTheDocument()
    expect(getByText('~0.0012 ETH')).toBeInTheDocument()
  })

  it('omits the gas row on the confirmation/receipt view (confirmedAt set)', () => {
    const { queryByText } = render(
      <DepositReviewSummary
        fromChainId={31337}
        amount={3_000_000n}
        fee={0n}
        netAmount={3_000_000n}
        nativeGas={nativeGas}
        confirmedAt={Date.now()}
      />,
    )
    expect(queryByText('Network gas')).toBeNull()
  })

  it('omits the gas row on the gasless path (no nativeGas)', () => {
    const { queryByText } = render(
      <DepositReviewSummary fromChainId={31337} amount={3_000_000n} fee={25_651n} netAmount={2_974_349n} />,
    )
    expect(queryByText('Network gas')).toBeNull()
  })

  it('shows the wallet and Armada addresses shortened, each with a copy button for the FULL address', async () => {
    const writeText = vi.fn(async () => {})
    Object.assign(navigator, { clipboard: { writeText } })
    const wallet = '0x1234567890abcdef1234567890abcdef12345678'
    const shielded = '0zk1qyk9nn28x0u3rwn5pknglda68wrn7gw6anjw8gg94mcj6eq5u48tlrv7j6fe3z53lama02nutwtcqc979wnce0'
    render(
      <DepositReviewSummary
        fromChainId={31337}
        amount={3_000_000n}
        fee={0n}
        netAmount={3_000_000n}
        walletAddress={wallet}
        shieldedAddress={shielded}
      />,
    )
    // Same shortened form as every other address row (ui/AddressText), the full address in the title.
    expect(screen.getByTitle(wallet)).toHaveTextContent('0x1234...5678')
    expect(screen.getByTitle(shielded)).toHaveTextContent('0zk1qyk9...nce0')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^Copy wallet address / }))
    })
    expect(writeText).toHaveBeenLastCalledWith(wallet)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^Copy Armada address / }))
    })
    expect(writeText).toHaveBeenLastCalledWith(shielded)
  })

  it('on a receipt, each address is the copy control and has no copy icon', async () => {
    const writeText = vi.fn(async () => {})
    Object.assign(navigator, { clipboard: { writeText } })
    const wallet = '0x1234567890abcdef1234567890abcdef12345678'
    const shielded = '0zk1qyk9nn28x0u3rwn5pknglda68wrn7gw6anjw8gg94mcj6eq5u48tlrv7j6fe3z53lama02nutwtcqc979wnce0'
    render(
      <DepositReviewSummary
        fromChainId={31337}
        amount={3_000_000n}
        fee={0n}
        netAmount={3_000_000n}
        walletAddress={wallet}
        shieldedAddress={shielded}
        confirmedAt={1_700_000_000_000}
      />,
    )
    const walletButton = screen.getByRole('button', { name: /^Copy wallet address / })
    const armadaButton = screen.getByRole('button', { name: /^Copy Armada address / })
    expect(walletButton).toHaveTextContent('0x1234...5678')
    expect(armadaButton).toHaveTextContent('0zk1qyk9...nce0')
    expect(walletButton.querySelector('svg')).toBeNull()
    expect(armadaButton.querySelector('svg')).toBeNull()
    await act(async () => {
      fireEvent.click(walletButton)
    })
    expect(writeText).toHaveBeenLastCalledWith(wallet)
  })

  it('explains a gasless cross-chain shield\'s fees as their parts: relayer, protocol, CCTP (5A)', async () => {
    render(<DepositReviewSummary fromChainId={84532} amount={3_000_000n} fee={25_651n} netAmount={2_974_349n} gasless estimated />)
    fireEvent.mouseEnter(screen.getAllByRole('button', { name: 'What is this fee?' })[0]!.parentElement as HTMLElement)
    await screen.findByRole('tooltip')
    expect(screen.getAllByRole('listitem').map((li) => li.textContent?.split(':')[0])).toEqual(['Relayer fee', 'Protocol fee', 'CCTP fee'])
  })

  it('explains a direct shield\'s fee (protocol only) and its network gas (5A)', async () => {
    render(<DepositReviewSummary fromChainId={31337} amount={3_000_000n} fee={15_000n} netAmount={2_985_000n} gasless={false} nativeGas={nativeGas} />)
    fireEvent.mouseEnter(screen.getAllByRole('button', { name: 'What is this fee?' })[0]!.parentElement as HTMLElement)
    expect(await screen.findByRole('tooltip')).toHaveTextContent('~0.5% shield fee')
    fireEvent.mouseLeave(screen.getAllByRole('button', { name: 'What is this fee?' })[0]!.parentElement as HTMLElement)
    fireEvent.mouseEnter(screen.getAllByRole('button', { name: 'What is this fee?' })[1]!.parentElement as HTMLElement)
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Paid in ETH from your wallet.')
  })
})
