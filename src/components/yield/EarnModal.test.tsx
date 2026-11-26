// ABOUTME: Tests for EarnModal orchestrator — opens on both yield kinds with the matching tab, switching tabs clears the amount,
// ABOUTME: a deposit's planned fee re-priced at Confirm, "Merge notes", withdrawal Max/fee, and record-driven confirmation figures.

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, act, waitFor, cleanup } from '@testing-library/react'
import { Provider, createStore } from 'jotai'
import { EarnModal } from './EarnModal'
import { mergeIntentAtom, openModalAtom, repeatIntentAtom, type RepeatIntent } from '@/state/ui'
import { txListAtom } from '@/state/tx'
import type { TxRecord } from '@/lib/tx/types'
import { activeShieldedWalletIdAtom, shieldedUsdcAtom, shieldedUsdcSpendableAtom, shieldedWalletsAtom, yieldSharesAtom } from '@/state/wallet'
import { feeQuoteAtom, feeQuoteFetchedAtAtom } from '@/state/fees'
import { withTestQueryClient } from '@/test-utils/queryClient'
import type { YieldRate } from '@/hooks/useYieldRate'
import { F, FOLD, G } from '@/test/fixtures/txValues'
import { headlineAmount, readFigures, summaryRow } from '@/test/summaryRows'

vi.mock('wagmi', () => ({
  useAccount: () => ({ isConnected: true, address: '0xabc' }),
}))

vi.mock('@rainbow-me/rainbowkit', async (importOriginal) => ({
  ...await importOriginal<typeof import('@rainbow-me/rainbowkit')>(),
  useConnectModal: () => ({ openConnectModal: vi.fn() }),
}))
import { acknowledgeHighFee } from '@/test/highFee'
import { ActivityReceipt } from '@/components/dashboard/ActivityReceipt/ActivityReceipt'

// useDisplayFees + useGasBalanceWarning hit wagmi hooks that require a WagmiProvider; these
// tests don't mount one. Stub with neutral defaults.
// This tab is the executor leader (single-tab test env) so useTx.submit isn't refused (P1-26).
// Healthy, resolved relayer so the submit gate (useRelayerSubmitBlock) never blocks Confirm.
vi.mock('@/hooks/useRelayerHealth', () => ({
  useRelayerHealth: () => ({
    isConfigured: true, isUnreachable: false, isChecking: false, isIndexerStalled: false,
    data: { status: 'healthy' }, refetch: vi.fn(),
  }),
}))

vi.mock('@/lib/tx/executor', async (importActual) => ({
  ...await importActual<typeof import('@/lib/tx/executor')>(),
  getIsLeader: () => true,
}))

vi.mock('@/hooks/useDisplayFees', () => ({
  useDisplayFees: () => ({
    fees: {
      protocolFee: 0n,
      gasFee: 0n,
      nativeGas: null,
      totalFee: 0n,
      feeInclusive: false,
    },
    isLoading: false,
  }),
}))
vi.mock('@/hooks/useGasBalanceWarning', () => ({
  useGasBalanceWarning: () => ({
    show: false,
    nativeSymbol: 'ETH',
    formattedBalance: null,
  }),
}))

// The vault rate is an on-chain read, unavailable in jsdom (the real hook resolves to null here). Tests that
// withdraw set a rate snapshot.
const hoistedRate = vi.hoisted(() => ({ rate: null as YieldRate | null }))
vi.mock('@/hooks/useYieldRate', async (importActual) => ({
  ...await importActual<typeof import('@/hooks/useYieldRate')>(),
  useYieldRate: () => ({ rate: hoistedRate.rate, refresh: vi.fn(async () => hoistedRate.rate) }),
}))

// Phase 7: tx/storage requires an unlocked keyManager (encrypted writes). UI tests don't drive
// onboarding; mock storage to no-op. Storage encryption is covered in lib/tx/storage.test.ts.
vi.mock('@/lib/tx/storage', () => ({
  putTxIfFresh: vi.fn(async () => true),
  putTx: vi.fn(async () => {}),
  deleteTx: vi.fn(async () => {}),
  loadAllTx: vi.fn(async () => []),
}))

// Submit always refetches a fresh quote (fee-refresh fix). Mock useFees so refresh() resolves the
// fake quote deterministically (the real refresh() hits fetchFees → network, unreachable in jsdom).
const hoistedFees = vi.hoisted(() => ({
  quote: {
    cacheId: 'test-cache',
    expiresAt: 0,
    chainId: 31337,
    broadcasterShieldedAddress: '0zk' + 'a'.repeat(64),
    fees: { transfer: '0', unshield: '0', crossContract: '0', crossChainShield: '0', crossChainUnshield: '0', shield: '0', shieldXchain: '0' },
  },
}))
vi.mock('@/hooks/useFees', () => ({
  useFees: () => ({
    quote: hoistedFees.quote,
    isStale: false,
    isUnavailable: false,
    refresh: vi.fn(async () => hoistedFees.quote),
  }),
  FEES_QUERY_KEY: ['fees'],
}))

const FAKE_QUOTE = {
  cacheId: 'test-cache',
  expiresAt: Date.now() + 5 * 60_000,
  chainId: 31337,
  broadcasterShieldedAddress: '0zk' + 'a'.repeat(64),
  fees: { transfer: '0', unshield: '0', crossContract: '0', crossChainShield: '0', crossChainUnshield: '0', shield: '0', shieldXchain: '0' },
}

// Vault actions never split: they're planned (fee + fragmentation) at the amount and review steps; each test
// sets the outcome. Like the real hook, it does nothing once disabled.
const hoistedCheck = vi.hoisted(() => {
  const defaults = () => ({
    fee: 0n as bigint | null,
    maxInput: null as bigint | null,
    error: null as string | null,
    remedy: null as 'merge-notes' | null,
    pending: false,
    blockReason: null as string | null,
    priceAt: vi.fn(async (_perProofFee: bigint) => 0n),
    invalidate: vi.fn(async () => {}),
  })
  return { defaults, result: defaults() }
})
// Like the real hook, it plans nothing while disabled or with no spend to plan (e.g. before the relayer quote loads).
vi.mock('@/hooks/useSpendCheck', () => ({
  useSpendCheck: (args: { enabled: boolean; spend: unknown }) =>
    args.enabled && args.spend !== null
      ? hoistedCheck.result
      : { ...hoistedCheck.result, fee: null, maxInput: null, error: null, remedy: null, pending: false, blockReason: null },
}))
beforeEach(() => {
  hoistedCheck.result = hoistedCheck.defaults()
  hoistedRate.rate = null
})

// A quote with a real per-proof fee, so showing the quote where the planned fee belongs would be visible.
function withQuotedVaultFee(run: () => Promise<void> | void) {
  return async () => {
    const original = hoistedFees.quote.fees.crossContract
    hoistedFees.quote.fees.crossContract = '1286550'
    try {
      await run()
    } finally {
      hoistedFees.quote.fees.crossContract = original
    }
  }
}

function renderModal(opts?: { open?: 'yield-deposit' | 'yield-withdraw' | false; shielded?: bigint; repeat?: RepeatIntent }) {
  const store = createStore()
  if (opts?.open) store.set(openModalAtom, opts.open)
  if (opts?.repeat) store.set(repeatIntentAtom, opts.repeat)
  if (opts?.shielded !== undefined) {
    store.set(shieldedUsdcAtom, opts.shielded)
    store.set(shieldedUsdcSpendableAtom, opts.shielded) // no pending in tests → spendable == total
  }
  // useTx.submit() refuses to write a record without an active shielded walletId (Phase 6
  // scoping invariant). Seed a placeholder so the Confirm flow doesn't trip the guard.
  store.set(activeShieldedWalletIdAtom, 'rg-test')
  store.set(shieldedWalletsAtom, {
    'rg-test': { id: 'rg-test', status: 'unlocked', shieldedAddress: '0zk1test' },
  } as never)
  store.set(feeQuoteAtom, FAKE_QUOTE)
  // staleAtom treats a quote with no fetch timestamp as stale (350e084), which would send
  // Confirm down the real refresh()/fetchFees path — unreachable in jsdom. A fresh
  // fetchedAt keeps the seeded FAKE_QUOTE inside the 4-minute freshness window.
  store.set(feeQuoteFetchedAtAtom, Date.now())
  render(withTestQueryClient(
    <Provider store={store}>
      <EarnModal />
    </Provider>,
  ))
  return store
}

describe('<EarnModal>', () => {
  it('renders nothing when modal is closed', () => {
    renderModal({ open: false })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it("opens with Add to vault selected when entry is 'yield-deposit'", () => {
    renderModal({ open: 'yield-deposit', shielded: 10_000_000n })
    expect(screen.getByRole('tab', { name: 'Add to vault' })).toHaveAttribute('aria-selected', 'true')
  })

  it("opens with Withdraw selected when entry is 'yield-withdraw'", () => {
    renderModal({ open: 'yield-withdraw', shielded: 10_000_000n })
    expect(screen.getByRole('tab', { name: 'Withdraw' })).toHaveAttribute('aria-selected', 'true')
  })

  it('switching tabs clears the amount field', () => {
    renderModal({ open: 'yield-deposit', shielded: 10_000_000n })
    fireEvent.change(screen.getByLabelText('Shielded vault deposit amount'), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('tab', { name: 'Withdraw' }))
    expect(screen.getByLabelText('Shielded vault withdrawal amount')).toHaveValue('')
  })

  it('advances to review on Continue with a valid amount (add tab)', () => {
    renderModal({ open: 'yield-deposit', shielded: 10_000_000n })
    fireEvent.change(screen.getByLabelText('Shielded vault deposit amount'), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: /Review/ }))
    expect(screen.getByRole('heading', { name: 'Review USDC shielded transfer to the vault' })).toBeInTheDocument()
  })

  it('Review says how long the vault deposit usually takes (5C)', () => {
    renderModal({ open: 'yield-deposit', shielded: 10_000_000n })
    fireEvent.change(screen.getByLabelText('Shielded vault deposit amount'), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: /Review/ }))
    expect(summaryRow('Est. time')).toBe('Usually takes ~15 sec')
  })

  it('a vault deposit shows the fee its plan charges (change folded in), not the one-proof quote', withQuotedVaultFee(() => {
    hoistedCheck.result = { ...hoistedCheck.defaults(), fee: 2_118_648n }
    renderModal({ open: 'yield-deposit', shielded: 10_000_000n })
    fireEvent.change(screen.getByLabelText('Shielded vault deposit amount'), { target: { value: '5' } })
    expect(screen.getByText(/2\.118648/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Review/ }))
    expect(screen.getByText(/7\.118648/)).toBeInTheDocument() // 5 + the planned fee
    expect(screen.queryByText(/1\.28655/)).toBeNull()
  }))

  it('a vault deposit shows "Estimating fees…" while it is planned, not the one-proof quote', withQuotedVaultFee(() => {
    hoistedCheck.result = { ...hoistedCheck.defaults(), fee: null, pending: true, blockReason: 'Checking your notes…' }
    renderModal({ open: 'yield-deposit', shielded: 10_000_000n })
    fireEvent.change(screen.getByLabelText('Shielded vault deposit amount'), { target: { value: '5' } })
    expect(screen.getByText(/Estimating fees…/)).toBeInTheDocument()
    expect(screen.queryByText(/1\.28655/)).toBeNull()
  }))

  it('a vault deposit that can\'t be made shows its fee as "—" and holds Confirm with the reason', withQuotedVaultFee(() => {
    hoistedCheck.result = { ...hoistedCheck.defaults(), fee: null, error: 'Insufficient shielded balance for this transaction.', blockReason: 'Insufficient shielded balance for this transaction.' }
    renderModal({ open: 'yield-deposit', shielded: 10_000_000n })
    fireEvent.change(screen.getByLabelText('Shielded vault deposit amount'), { target: { value: '5' } })
    expect(screen.getByText('+ — FEE')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Review/ }))
    expect(screen.getByText('Insufficient shielded balance for this transaction.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Confirm deposit/ })).toBeDisabled()
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(2) // Fees and Total
  }))

  it('a vault deposit does not create a second record when Confirm is double-clicked (P0-7)', withQuotedVaultFee(async () => {
    // Each click awaits a fresh quote before submitting — EarnModal's submittingRef guard makes the second a no-op.
    const store = renderModal({ open: 'yield-deposit', shielded: 10_000_000n })
    fireEvent.change(screen.getByLabelText('Shielded vault deposit amount'), { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: /Review/ }))
    acknowledgeHighFee()
    const confirm = screen.getByRole('button', { name: /Confirm deposit/ })
    await act(async () => {
      fireEvent.click(confirm)
      fireEvent.click(confirm)
    })
    await waitFor(() => expect(store.get(txListAtom).some((r) => r.kind === 'yield-deposit')).toBe(true))
    await act(async () => { await new Promise((r) => setTimeout(r, 50)) })
    expect(store.get(txListAtom).filter((r) => r.kind === 'yield-deposit')).toHaveLength(1)
  }))

  it('a vault deposit re-prices at the fresh quote and records its planned total with the per-proof fee', withQuotedVaultFee(async () => {
    hoistedCheck.result = { ...hoistedCheck.defaults(), fee: 2_118_648n, priceAt: vi.fn(async () => 2_118_648n) }
    const store = renderModal({ open: 'yield-deposit', shielded: 10_000_000n })
    fireEvent.change(screen.getByLabelText('Shielded vault deposit amount'), { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: /Review/ }))
    acknowledgeHighFee()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Confirm deposit/ }))
    })
    await waitFor(() => expect(store.get(txListAtom).some((r) => r.kind === 'yield-deposit')).toBe(true))
    expect(hoistedCheck.result.priceAt).toHaveBeenCalledWith(1_286_550n)
    const record = store.get(txListAtom).find((r) => r.kind === 'yield-deposit') as TxRecord<'yield-deposit'>
    expect(record.meta.broadcasterFeeAmount).toBe(2_118_648n)
    expect(record.meta.broadcasterFeePerProof).toBe(1_286_550n)
  }))

  it('a vault deposit returns to Review with the fee-updated banner when the re-priced fee differs', withQuotedVaultFee(async () => {
    hoistedCheck.result = { ...hoistedCheck.defaults(), fee: 1_286_550n, priceAt: vi.fn(async () => 2_118_648n) }
    const store = renderModal({ open: 'yield-deposit', shielded: 10_000_000n })
    fireEvent.change(screen.getByLabelText('Shielded vault deposit amount'), { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: /Review/ }))
    acknowledgeHighFee()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Confirm deposit/ }))
    })
    await waitFor(() => expect(hoistedCheck.result.invalidate).toHaveBeenCalled())
    expect(store.get(txListAtom).some((r) => r.kind === 'yield-deposit')).toBe(false)
    expect(screen.getByRole('button', { name: /Confirm deposit/ })).toBeInTheDocument()
    expect(screen.getByText(/fee changed/)).toBeInTheDocument()
  }))

  it('a vault deposit offers its Max from the SDK (one proof, one tree), not balance minus a fee', () => {
    hoistedCheck.result = { ...hoistedCheck.defaults(), maxInput: 5_832_098n }
    renderModal({ open: 'yield-deposit', shielded: 10_000_000n })
    fireEvent.click(screen.getByRole('button', { name: /choose a portion/ }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Maximum' }))
    expect(screen.getByLabelText('Shielded vault deposit amount')).toHaveValue('5.832098')
  })

  it('a vault withdrawal keeps the quoted fee: its plan has no fee note (the fee comes from the proceeds)', withQuotedVaultFee(() => {
    hoistedCheck.result = { ...hoistedCheck.defaults(), fee: 0n }
    renderModal({ open: 'yield-withdraw', shielded: 10_000_000n })
    fireEvent.change(screen.getByLabelText('Shielded vault withdrawal amount'), { target: { value: '5' } })
    expect(screen.getByText(/1\.28655/)).toBeInTheDocument()
  }))

  it('a vault deposit holds Confirm while its notes are being checked', () => {
    hoistedCheck.result = { ...hoistedCheck.defaults(), fee: null, pending: true, blockReason: 'Checking your notes…' }
    renderModal({ open: 'yield-deposit', shielded: 10_000_000n })
    fireEvent.change(screen.getByLabelText('Shielded vault deposit amount'), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: /Review/ }))
    expect(screen.getByText('Checking your notes…')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Confirm deposit/ })).toBeDisabled()
  })

  it('a deposit the wallet is too fragmented for offers "Merge notes" at review, with Confirm disabled', () => {
    hoistedCheck.result = { ...hoistedCheck.defaults(), fee: null, error: 'Your balance is spread across too many small notes for this transaction. Merge your notes, then try again.', remedy: 'merge-notes' }
    const store = renderModal({ open: 'yield-deposit', shielded: 10_000_000n })
    fireEvent.change(screen.getByLabelText('Shielded vault deposit amount'), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: /Review/ }))
    expect(screen.getByText('Too many small notes')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Confirm deposit/ })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Merge notes' }))
    expect(store.get(openModalAtom)).toBe('merge')
    expect(store.get(mergeIntentAtom)).toEqual({ token: 'usdc', blocked: { kind: 'yield-deposit', amount: 3_000_000n, perProofFee: 0n } })
  })

  it('offers "Merge notes" when the deposit failed because the wallet is too fragmented', async () => {
    const store = renderModal({ open: 'yield-deposit', shielded: 10_000_000n })
    fireEvent.change(screen.getByLabelText('Shielded vault deposit amount'), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: /Review/ }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Confirm deposit/ }))
    })
    await waitFor(() => expect(screen.getByText('Preparing transaction')).toBeInTheDocument())
    act(() => {
      store.set(txListAtom, store.get(txListAtom).map((r) =>
        r.kind === 'yield-deposit'
          ? ({ ...r, executionState: 'failed', artifacts: { ...r.artifacts, error: { code: 'PRE_FLIGHT_REVERT', message: 'Merge your notes, then try again.', remedy: 'merge-notes' } } } as TxRecord)
          : r,
      ))
    })
    // Failed before anything was sent: the error step says where the USDC is (7A).
    expect(await screen.findByText(/Your USDC is still in your private balance\./)).toBeInTheDocument()
    fireEvent.click(await screen.findByRole('button', { name: 'Merge notes' }))
    expect(store.get(openModalAtom)).toBe('merge')
    expect(store.get(mergeIntentAtom)).toMatchObject({ token: 'usdc', blocked: { kind: 'yield-deposit', amount: 3_000_000n } })
  })

  it('"Deposit again" / "Withdraw again" from a receipt opens that tab with the amount filled in, and consumes it (8C)', () => {
    const store = renderModal({ open: 'yield-withdraw', shielded: 10_000_000n, repeat: { flow: 'earn', direction: 'withdraw', amount: '0.75' } })
    expect(screen.getByLabelText('Shielded vault withdrawal amount')).toHaveValue('0.75')
    expect(store.get(repeatIntentAtom)).toBeNull()
  })

  it('Cancel closes the modal', () => {
    const store = renderModal({ open: 'yield-deposit', shielded: 10_000_000n })
    fireEvent.click(screen.getByRole('button', { name: /Cancel/ }))
    expect(store.get(openModalAtom)).toBeNull()
  })

  describe('the confirmation screen shows the figures its record carries (spec fixture)', () => {
    /** Settle the submitted `kind` record with `meta` patched in, as its handler would. */
    function settle(store: ReturnType<typeof renderModal>, kind: TxRecord['kind'], meta: Record<string, unknown>) {
      act(() => {
        store.set(txListAtom, store.get(txListAtom).map((r) =>
          r.kind === kind ? ({ ...r, executionState: 'completed', stage: 'hub-confirmed', meta: { ...r.meta, ...meta } } as TxRecord) : r,
        ))
      })
    }

    it('vault deposit, charged a fold-in fee: Fees F + change, total deducted amount + fee (YD-1…YD-3)', async () => {
      hoistedCheck.result = { ...hoistedCheck.defaults(), fee: F, priceAt: vi.fn(async () => F) }
      const store = renderModal({ open: 'yield-deposit', shielded: 20_000_000n })
      fireEvent.change(screen.getByLabelText('Shielded vault deposit amount'), { target: { value: '10' } })
      fireEvent.click(screen.getByRole('button', { name: /Review/ }))
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Confirm deposit/ }))
      })
      await waitFor(() => expect(store.get(txListAtom).some((r) => r.kind === 'yield-deposit')).toBe(true))
      settle(store, 'yield-deposit', { broadcasterFeeAmount: F + FOLD })
      await waitFor(() => expect(screen.getByText('Total deducted from balance')).toBeInTheDocument())
      expect(headlineAmount()).toBe('10')
      expect(summaryRow('Fees')).toBe('1.12346 USDC')
      expect(summaryRow('Total deducted from balance')).toBe('11.12346 USDC')
    })

    it('vault withdrawal, reconciled to the redeemed gross: headline G, Fees F, received G − F (YD-10…YD-12)', async () => {
      hoistedRate.rate = { rate: 1_050_000n, apyBps: 500, fetchedAt: 0 } as unknown as YieldRate
      const original = hoistedFees.quote.fees.crossContract
      hoistedFees.quote.fees.crossContract = String(F)
      try {
        const store = renderModal({ open: 'yield-withdraw', shielded: 20_000_000n })
        act(() => store.set(yieldSharesAtom, 20n * 10n ** 18n))
        fireEvent.change(screen.getByLabelText('Shielded vault withdrawal amount'), { target: { value: '10' } })
        fireEvent.click(screen.getByRole('button', { name: /Review/ }))
        await act(async () => {
          fireEvent.click(screen.getByRole('button', { name: /^Confirm/ }))
        })
        await waitFor(() => expect(store.get(txListAtom).some((r) => r.kind === 'yield-withdraw')).toBe(true))
        settle(store, 'yield-withdraw', { amount: G, broadcasterFeeAmount: F, amountIsEstimate: false })
        await waitFor(() => expect(screen.getByText('Received into shielded balance')).toBeInTheDocument())
        expect(headlineAmount()).toBe('9.999999')
        expect(summaryRow('Fees')).toBe('1.000003 USDC')
        expect(summaryRow('Received into shielded balance')).toBe('8.999996 USDC')
      } finally {
        hoistedFees.quote.fees.crossContract = original
      }
    })
  })

  describe('a vault withdrawal\'s Max redeems every spendable share (YD-16, #82)', () => {
    // The SDK's max in shares (spendable, one proof, one tree) — less than the vault position, which counts
    // pending shares. At this rate it's worth 10.000009 USDC; converting that back to shares would leave dust.
    const MAX_SHARES = 9_523_809_523_809_523_809n
    const RATE = { rate: 1_050_001n, apyBps: 500n, fetchedAt: 0 } as unknown as YieldRate

    it('Max offers what the SDK can redeem, and submits exactly those shares — no dust left behind', async () => {
      hoistedRate.rate = RATE
      hoistedCheck.result = { ...hoistedCheck.defaults(), fee: 0n, maxInput: MAX_SHARES }
      const store = renderModal({ open: 'yield-withdraw', shielded: 20_000_000n })
      act(() => store.set(yieldSharesAtom, 20n * 10n ** 18n))
      fireEvent.click(screen.getByRole('button', { name: /choose a portion/ }))
      fireEvent.click(screen.getByRole('menuitem', { name: 'Maximum' }))
      expect(screen.getByLabelText('Shielded vault withdrawal amount')).toHaveValue('10.000009')
      fireEvent.click(screen.getByRole('button', { name: /Review/ }))
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /^Confirm/ }))
      })
      await waitFor(() => expect(store.get(txListAtom).some((r) => r.kind === 'yield-withdraw')).toBe(true))
      const record = store.get(txListAtom).find((r) => r.kind === 'yield-withdraw') as TxRecord<'yield-withdraw'>
      expect(record.meta).toMatchObject({ shares: MAX_SHARES, amount: 10_000_009n })
    })

    it('an amount below Max still redeems its value in shares', async () => {
      hoistedRate.rate = RATE
      hoistedCheck.result = { ...hoistedCheck.defaults(), fee: 0n, maxInput: MAX_SHARES }
      const store = renderModal({ open: 'yield-withdraw', shielded: 20_000_000n })
      act(() => store.set(yieldSharesAtom, 20n * 10n ** 18n))
      fireEvent.change(screen.getByLabelText('Shielded vault withdrawal amount'), { target: { value: '5' } })
      fireEvent.click(screen.getByRole('button', { name: /Review/ }))
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /^Confirm/ }))
      })
      await waitFor(() => expect(store.get(txListAtom).some((r) => r.kind === 'yield-withdraw')).toBe(true))
      const record = store.get(txListAtom).find((r) => r.kind === 'yield-withdraw') as TxRecord<'yield-withdraw'>
      expect(record.meta.shares).toBe((5_000_000n * 10n ** 18n) / 1_050_001n)
    })
  })

  it('a vault withdrawal\'s fee breakdown: the net received, no "Total deducted" — the fee comes from the proceeds (YD-12, YD-13)', async () => {
    hoistedRate.rate = { rate: 1_000_000n, apyBps: 500, fetchedAt: 0 } as unknown as YieldRate
    const original = hoistedFees.quote.fees.crossContract
    hoistedFees.quote.fees.crossContract = String(F)
    try {
      const store = renderModal({ open: 'yield-withdraw', shielded: 20_000_000n })
      act(() => store.set(yieldSharesAtom, 20n * 10n ** 18n))
      fireEvent.change(screen.getByLabelText('Shielded vault withdrawal amount'), { target: { value: '10' } })
      fireEvent.focus(screen.getByRole('button', { name: 'Fee breakdown' }))
      const tooltip = await screen.findByRole('tooltip')
      expect(tooltip).toHaveTextContent("You'll receive into shielded balance: 8.999997 USDC")
      expect(tooltip).not.toHaveTextContent('Total deducted')
      expect(tooltip).toHaveTextContent('comes out of the redeemed proceeds')
    } finally {
      hoistedFees.quote.fees.crossContract = original
    }
  })

  it('the confirmation screen shows the APY frozen on the record at submit, not the live rate (YD-4, G-1)', async () => {
    hoistedRate.rate = { rate: 1_000_000n, apyBps: 450n, fetchedAt: 0 } as unknown as YieldRate
    hoistedCheck.result = { ...hoistedCheck.defaults(), fee: F, priceAt: vi.fn(async () => F) }
    const store = renderModal({ open: 'yield-deposit', shielded: 20_000_000n })
    fireEvent.change(screen.getByLabelText('Shielded vault deposit amount'), { target: { value: '10' } })
    fireEvent.click(screen.getByRole('button', { name: /Review/ }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Confirm deposit/ }))
    })
    await waitFor(() => expect(store.get(txListAtom).some((r) => r.kind === 'yield-deposit')).toBe(true))
    // The vault rate moves after submit; the record keeps the rate the user reviewed.
    hoistedRate.rate = { rate: 1_000_000n, apyBps: 900n, fetchedAt: 1 } as unknown as YieldRate
    act(() => {
      store.set(txListAtom, store.get(txListAtom).map((r) =>
        r.kind === 'yield-deposit' ? ({ ...r, executionState: 'completed', stage: 'hub-confirmed' } as TxRecord) : r,
      ))
    })
    await waitFor(() => expect(screen.getByText('Total deducted from balance')).toBeInTheDocument())
    expect(screen.getByText('~4.50%')).toBeInTheDocument()
    expect(screen.queryByText('~9.00%')).toBeNull()
  })

  describe('before the relayer quote loads: no fee ("—") and Confirm held (G-4)', () => {
    function withNoQuote(run: () => void) {
      const original = hoistedFees.quote
      ;(hoistedFees as { quote: typeof original | null }).quote = null
      try {
        run()
      } finally {
        hoistedFees.quote = original
      }
    }

    it('a vault deposit', () => withNoQuote(() => {
      hoistedCheck.result = { ...hoistedCheck.defaults(), fee: 0n, priceAt: vi.fn(async () => 0n) }
      renderModal({ open: 'yield-deposit', shielded: 20_000_000n })
      fireEvent.change(screen.getByLabelText('Shielded vault deposit amount'), { target: { value: '3' } })
      expect(screen.getByText('Estimating fees…')).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: /Review/ }))
      expect(summaryRow('Fees')).toBe('—')
      expect(summaryRow('Total deducted from balance')).toBe('—')
      expect(screen.getByText('Getting the relayer fee…')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Confirm deposit/ })).toBeDisabled()
    }))

    it('a vault withdrawal — its fee is the quote, so it would read "0.00"', () => withNoQuote(() => {
      hoistedRate.rate = { rate: 1_000_000n, apyBps: 500n, fetchedAt: 0 } as unknown as YieldRate
      const store = renderModal({ open: 'yield-withdraw', shielded: 20_000_000n })
      act(() => store.set(yieldSharesAtom, 20n * 10n ** 18n))
      fireEvent.change(screen.getByLabelText('Shielded vault withdrawal amount'), { target: { value: '3' } })
      expect(screen.getByText('Estimating fees…')).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: /Review/ }))
      expect(summaryRow('Fees')).toBe('—')
      expect(summaryRow("You'll receive into shielded balance")).toBe('—')
      expect(screen.getByText('Getting the relayer fee…')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /^Confirm/ })).toBeDisabled()
    }))
  })

  describe('Review, the confirmation screen and the Activity receipt show the same figures (G-1, G-2)', () => {
    async function settleAndRead(store: ReturnType<typeof renderModal>, kind: TxRecord['kind'], rows: Record<string, string>) {
      await waitFor(() => expect(store.get(txListAtom).some((r) => r.kind === kind)).toBe(true))
      act(() => {
        store.set(txListAtom, store.get(txListAtom).map((r) =>
          r.kind === kind ? ({ ...r, executionState: 'completed', stage: 'hub-confirmed' } as TxRecord) : r,
        ))
      })
      await waitFor(() => expect(screen.getByText(rows.net!)).toBeInTheDocument())
      const confirm = readFigures(rows)
      const record = store.get(txListAtom).find((r) => r.kind === kind)!
      cleanup()
      render(<ActivityReceipt record={record} open onClose={vi.fn()} />)
      return { confirm, receipt: readFigures(rows) }
    }

    it('vault deposit', async () => {
      hoistedCheck.result = { ...hoistedCheck.defaults(), fee: F + FOLD, priceAt: vi.fn(async () => F + FOLD) }
      const store = renderModal({ open: 'yield-deposit', shielded: 20_000_000n })
      fireEvent.change(screen.getByLabelText('Shielded vault deposit amount'), { target: { value: '10' } })
      fireEvent.click(screen.getByRole('button', { name: /Review/ }))
      const rows = { fees: 'Fees', net: 'Total deducted from balance' }
      const review = readFigures(rows)
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Confirm deposit/ }))
      })
      const { confirm, receipt } = await settleAndRead(store, 'yield-deposit', rows)
      expect(review).toEqual({ headline: '10', fees: '1.12346 USDC', net: '11.12346 USDC' })
      expect(confirm).toEqual(review)
      expect(receipt).toEqual(review)
    })

    it('vault withdrawal, redeemed at the reviewed estimate', async () => {
      hoistedRate.rate = { rate: 1_000_000n, apyBps: 500, fetchedAt: 0 } as unknown as YieldRate
      const original = hoistedFees.quote.fees.crossContract
      hoistedFees.quote.fees.crossContract = String(F)
      try {
        const store = renderModal({ open: 'yield-withdraw', shielded: 20_000_000n })
        act(() => store.set(yieldSharesAtom, 20n * 10n ** 18n))
        fireEvent.change(screen.getByLabelText('Shielded vault withdrawal amount'), { target: { value: '10' } })
        fireEvent.click(screen.getByRole('button', { name: /Review/ }))
        const review = readFigures({ fees: 'Fees', net: "You'll receive into shielded balance" })
        await act(async () => {
          fireEvent.click(screen.getByRole('button', { name: /^Confirm/ }))
        })
        const { confirm, receipt } = await settleAndRead(store, 'yield-withdraw', { fees: 'Fees', net: 'Received into shielded balance' })
        expect(review).toEqual({ headline: '10', fees: '1.000003 USDC', net: '8.999997 USDC' })
        expect(confirm).toEqual(review)
        expect(receipt).toEqual(review)
      } finally {
        hoistedFees.quote.fees.crossContract = original
      }
    })
  })
})
