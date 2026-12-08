// ABOUTME: Tests for SendModal orchestrator — address-driven kind selection, the recipient→amount→review→progress flow, prefilled entry,
// ABOUTME: planned fees (split sends, unshields) re-priced at Confirm, "Merge notes", self-send refusal and record-driven confirmation figures.

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, act, waitFor, cleanup } from '@testing-library/react'
import { Provider, createStore } from 'jotai'
import { SendModal } from './SendModal'
import { mergeIntentAtom, openModalAtom, paymentIntentAtom, repeatIntentAtom, type RepeatIntent } from '@/state/ui'
import {
  activeShieldedWalletIdAtom,
  shieldedWalletsAtom,
  evmAddressAtom,
  shieldedUsdcAtom,
  shieldedUsdcSpendableAtom,
} from '@/state/wallet'
import { feeQuoteAtom, feeQuoteFetchedAtAtom } from '@/state/fees'
import { getChainById, getNetworkConfig } from '@/config/network'
import { withTestQueryClient } from '@/test-utils/queryClient'
import { txListAtom, upsertTxAtom } from '@/state/tx'
import { markCancelled } from '@/lib/tx/reducer'
import type { TxRecord } from '@/lib/tx/types'
import { cctpFastFeeForAmount } from '@/lib/relayer'
import { C, C_ACTUAL, F } from '@/test/fixtures/txValues'
import { headlineAmount, readFigures, summaryRow } from '@/test/summaryRows'
import { acknowledgeHighFee } from '@/test/highFee'
import { ActivityReceipt } from '@/components/dashboard/ActivityReceipt/ActivityReceipt'
import { validateShieldedAddressStrict } from '@/lib/address'

// useDisplayFees + useGasBalanceWarning hit wagmi hooks that require a WagmiProvider; these
// tests don't mount one. Stub with neutral defaults so the modal renders.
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

// SendModal reads the connected wallet's connector via wagmi's useAccount to brand the recipient
// row glyph; these tests don't mount a WagmiProvider, so stub it with a MetaMask connector.
vi.mock('wagmi', async (importOriginal) => ({
  ...await importOriginal<typeof import('wagmi')>(),
  useAccount: () => ({ connector: { name: 'MetaMask' } }),
}))

vi.mock('@rainbow-me/rainbowkit', async (importOriginal) => ({
  ...await importOriginal<typeof import('@rainbow-me/rainbowkit')>(),
  useConnectModal: () => ({ openConnectModal: vi.fn() }),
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

// A private send is priced by planning it through the SDK (review-time split fee). The SDK can't load in
// jsdom, so stub the pricing hook with a controllable plan; each test sets what the planner "found".
const hoistedPlan = vi.hoisted(() => {
  const defaults = () => ({
    fee: 0n as bigint | null,
    proofs: 1 as number | null,
    maxInput: null as bigint | null,
    error: null as string | null,
    remedy: null as 'merge-notes' | null,
    pending: false,
    priceAt: vi.fn(async () => 0n),
    invalidate: vi.fn(async () => {}),
  })
  return { defaults, plan: defaults() }
})
// Like the real hook, it prices nothing once disabled (it only runs on the amount + review steps).
// Like the real hook, it prices nothing once disabled or without a relayer quote.
vi.mock('@/hooks/useTransferFeePlan', () => ({
  useTransferFeePlan: (args: { enabled: boolean; quote: unknown }) =>
    args.enabled && args.quote !== null
      ? hoistedPlan.plan
      : { ...hoistedPlan.plan, fee: null, proofs: null, maxInput: null, pending: false },
}))

// Public (0x) sends are unshields, dry-run at review for fragmentation; each test sets the outcome.
// Like the real hook, it plans the spend's fee (the SDK can fold small change into it) and does nothing once disabled.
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

// The private-send submit path strict-validates the 0zk recipient via the SDK
// (validateShieldedAddressStrict → dynamic import), which crashes jsdom at load. Keep the sync
// validators real; stub only the strict async check to pass for the test's fake 0zk fixture.
vi.mock('@/lib/address', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/address')>()),
  validateShieldedAddressStrict: vi.fn(async () => true),
}))

// Phase 7: tx/storage requires an unlocked keyManager (encrypted writes). UI tests don't drive
// onboarding; mock storage to no-op. Storage encryption is covered in lib/tx/storage.test.ts.
vi.mock('@/lib/tx/storage', () => ({
  putTxIfFresh: vi.fn(async () => true),
  putTx: vi.fn(async () => {}),
  deleteTx: vi.fn(async () => {}),
  loadAllTx: vi.fn(async () => []),
}))

const VALID_EVM = '0x1234567890abcdef1234567890abcdef12345678'
const VALID_0ZK = '0zk' + 'a'.repeat(40)

const FAKE_QUOTE = {
  cacheId: 'test-cache',
  expiresAt: Date.now() + 5 * 60_000,
  chainId: 31337,
  // Shape-valid 0zk for the submit-time isShieldedAddress() broadcaster-address check.
  broadcasterShieldedAddress: '0zk' + 'a'.repeat(64),
  fees: { transfer: '0', unshield: '0', crossContract: '0', crossChainShield: '0', crossChainUnshield: '0', shield: '0', shieldXchain: '0' },
}

function renderModal(opts?: {
  open?: 'payment' | false
  shielded?: bigint
  evm?: string
  intent?: { recipient: string; amount?: string }
  repeat?: RepeatIntent
  locked?: boolean
}) {
  const store = createStore()
  if (opts?.open) store.set(openModalAtom, opts.open)
  if (opts?.intent) store.set(paymentIntentAtom, opts.intent)
  if (opts?.repeat) store.set(repeatIntentAtom, opts.repeat)
  if (opts?.shielded !== undefined) {
    store.set(shieldedUsdcAtom, opts.shielded)
    store.set(shieldedUsdcSpendableAtom, opts.shielded) // no pending in tests → spendable == total
  }
  if (opts?.evm) store.set(evmAddressAtom, opts.evm)
  // useTx.submit() refuses to write a record without an active shielded walletId (Phase 6
  // scoping invariant). Seed a placeholder so the Confirm flow doesn't trip the guard.
  store.set(activeShieldedWalletIdAtom, 'rg-test')
  store.set(shieldedWalletsAtom, {
    'rg-test': { id: 'rg-test', status: opts?.locked ? 'locked' : 'unlocked', shieldedAddress: '0zk1test' },
  } as never)
  store.set(feeQuoteAtom, FAKE_QUOTE)
  // staleAtom treats a quote with no fetch timestamp as stale (350e084), which would send
  // Confirm down the real refresh()/fetchFees path — unreachable in jsdom. A fresh
  // fetchedAt keeps the seeded FAKE_QUOTE inside the 4-minute freshness window.
  store.set(feeQuoteFetchedAtAtom, Date.now())
  render(withTestQueryClient(
    <Provider store={store}>
      <SendModal />
    </Provider>,
  ))
  return store
}

/** Advance the recipient step: type an address, (optionally) pick a chain via the popover, click Continue. */
function completeRecipientStep(recipient: string, chainValue?: string) {
  fireEvent.change(screen.getByLabelText('Recipient address'), { target: { value: recipient } })
  if (chainValue !== undefined) {
    // Open the styled chain popover and click the option whose label matches the chainId.
    fireEvent.click(screen.getByLabelText('Destination chain'))
    const name = getChainById(Number(chainValue))?.name ?? chainValue
    fireEvent.click(screen.getByRole('option', { name }))
  }
  fireEvent.click(screen.getByRole('button', { name: /Continue/ }))
}

describe('<SendModal>', () => {
  beforeEach(() => {
    hoistedPlan.plan = hoistedPlan.defaults()
    hoistedCheck.result = hoistedCheck.defaults()
  })

  it('a public send holds Confirm while its notes are being checked', () => {
    hoistedCheck.result = { ...hoistedCheck.defaults(), fee: null, pending: true, blockReason: 'Checking your notes…' }
    renderModal({ open: 'payment', shielded: 10_000_000n })
    completeRecipientStep(VALID_EVM, '31337')
    fireEvent.change(screen.getByLabelText('Send amount'), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: /Review/ }))
    expect(screen.getByText('Checking your notes…')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Confirm send/ })).toBeDisabled()
  })

  it('a public send the wallet is too fragmented for offers "Merge notes" at review, before anything is sent', () => {
    hoistedCheck.result = { ...hoistedCheck.defaults(), fee: null, error: 'Your balance is spread across too many small notes for this transaction. Merge your notes, then try again.', remedy: 'merge-notes' }
    const store = renderModal({ open: 'payment', shielded: 10_000_000n })
    completeRecipientStep(VALID_EVM, '31337')
    fireEvent.change(screen.getByLabelText('Send amount'), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: /Review/ }))
    expect(screen.getByText('Too many small notes')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Confirm send/ })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Merge notes' }))
    expect(store.get(openModalAtom)).toBe('merge')
    expect(store.get(mergeIntentAtom)).toEqual({
      token: 'usdc',
      blocked: { kind: 'unshield-local', amount: 3_000_000n, perProofFee: 0n },
    })
  })

  it('renders nothing when no send/withdraw modal is open', () => {
    renderModal({ open: false })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('opens the send variant on the recipient step with the "Send" title', () => {
    renderModal({ open: 'payment', shielded: 10_000_000n })
    expect(screen.getByRole('dialog', { name: 'Send' })).toBeInTheDocument()
    expect(screen.getByLabelText('Recipient address')).toBeInTheDocument()
  })

  it('opens directly on Review from a pay-via-link intent and consumes it', () => {
    const store = renderModal({
      open: 'payment',
      shielded: 10_000_000n,
      intent: { recipient: VALID_0ZK, amount: '25' },
    })
    // Recipient + amount are both known, so the flow jumps past the recipient/amount steps.
    expect(screen.getByRole('heading', { name: 'Review your USDC shielded transfer' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Confirm send' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Recipient address')).toBeNull()
    // The intent is consumed on open so it can't re-fire.
    expect(store.get(paymentIntentAtom)).toBeNull()
  })

  it('"Send again" from a receipt opens on the amount step with the recipient, chain and amount filled in, and consumes it (8C)', () => {
    const client = getNetworkConfig().clients[0]
    if (!client) throw new Error('expected a client chain')
    const store = renderModal({
      open: 'payment',
      shielded: 10_000_000n,
      repeat: { flow: 'send', recipient: VALID_EVM, amount: '2.5', destChainId: client.chainId },
    })
    expect(screen.getByLabelText('Send amount')).toHaveValue('2.5')
    expect(screen.queryByLabelText('Recipient address')).toBeNull()
    expect(store.get(repeatIntentAtom)).toBeNull()
    // Back on the recipient step: the same address, on the same chain.
    fireEvent.click(screen.getByRole('button', { name: /Back/ }))
    // (Shown as its public identity, the full address in the button's name.)
    expect(screen.getByRole('button', { name: `Public address, ${VALID_EVM}. Edit address` })).toBeInTheDocument()
    expect(screen.getByLabelText('Destination chain')).toHaveTextContent(client.name)
  })

  it.each([
    ['an amount-less link (no amount to review yet)', { recipient: VALID_0ZK }, false, ''],
    ['a link with an amount while locked (Review signs in first)', { recipient: VALID_0ZK, amount: '25' }, true, '25'],
  ])('lands on the amount step for %s', (_name, intent, locked, amount) => {
    renderModal({ open: 'payment', shielded: 10_000_000n, intent, locked })
    // The recipient is already seeded, so the recipient step is skipped.
    expect(screen.queryByLabelText('Recipient address')).toBeNull()
    expect(screen.getByLabelText('Send amount')).toHaveValue(amount)
  })

  it('Continue enables only once the recipient is a valid address', () => {
    renderModal({ open: 'payment', shielded: 10_000_000n })
    // Empty + invalid: the CTA is always present but disabled + labeled "Enter address".
    expect(screen.getByRole('button', { name: /Enter address/ })).toHaveAttribute('aria-disabled', 'true')
    fireEvent.change(screen.getByLabelText('Recipient address'), { target: { value: 'not-an-address' } })
    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Enter address/ })).toHaveAttribute('aria-disabled', 'true')
    fireEvent.change(screen.getByLabelText('Recipient address'), { target: { value: VALID_0ZK } })
    expect(screen.getByRole('button', { name: /^Continue$/ })).not.toBeDisabled()
  })

  it('0zk recipient → transfer-shielded: review shows the "Private" privacy row + no network row', () => {
    renderModal({ open: 'payment', shielded: 10_000_000n })
    completeRecipientStep(VALID_0ZK)
    fireEvent.change(screen.getByLabelText('Send amount'), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: /Review/ }))
    expect(screen.getByText('Shielded transfer.')).toBeInTheDocument()
    expect(screen.queryByText('Network')).toBeNull()
  })

  it('Review says how long the send usually takes; cross-chain adds the fast CCTP transfer (5C, 14E)', () => {
    renderModal({ open: 'payment', shielded: 10_000_000n })
    completeRecipientStep(VALID_0ZK)
    fireEvent.change(screen.getByLabelText('Send amount'), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: /Review/ }))
    expect(summaryRow('Est. time')).toBe('Usually takes ~15 sec')
    cleanup()
    renderModal({ open: 'payment', shielded: 10_000_000n })
    completeRecipientStep(VALID_EVM, '31338')
    fireEvent.change(screen.getByLabelText('Send amount'), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: /Review/ }))
    expect(summaryRow('Est. time')).toBe('Usually takes ~40 sec \u00b7 fast CCTP transfer')
  })

  it('0x recipient to hub → unshield-local: review shows the "Public" privacy row + hub network', () => {
    renderModal({ open: 'payment', shielded: 10_000_000n })
    completeRecipientStep(VALID_EVM, '31337')
    fireEvent.change(screen.getByLabelText('Send amount'), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: /Review/ }))
    expect(screen.getByText('Public transfer.')).toBeInTheDocument()
    expect(screen.getByText(/Anvil Hub/)).toBeInTheDocument()
  })

  it('0x recipient to a client chain → unshield-xchain: review shows the client network name', () => {
    renderModal({ open: 'payment', shielded: 10_000_000n })
    completeRecipientStep(VALID_EVM, '31338')
    fireEvent.change(screen.getByLabelText('Send amount'), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: /Review/ }))
    expect(screen.getByText(/Anvil Client A/)).toBeInTheDocument()
  })

  it('a tx cancelled while its proof is building returns the flow to Review — nothing was sent', async () => {
    const store = renderModal({ open: 'payment', shielded: 10_000_000n })
    completeRecipientStep(VALID_0ZK)
    fireEvent.change(screen.getByLabelText('Send amount'), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: /Review/ }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Confirm send/ }))
    })
    await waitFor(() => expect(screen.getByText('Preparing transaction')).toBeInTheDocument())
    // The executor's cancelTx settles the record as cancelled (TxCancelButton's own test covers the click → cancelTx).
    const record = store.get(txListAtom).find((r) => r.kind === 'transfer-shielded')
    expect(record).toBeDefined()
    act(() => store.set(upsertTxAtom, markCancelled(record as TxRecord)))
    await waitFor(() => expect(screen.getByRole('button', { name: /Confirm send/ })).toBeInTheDocument())
  })

  it('unshield-local Confirm advances to the progress step', async () => {
    renderModal({ open: 'payment', shielded: 10_000_000n })
    completeRecipientStep(VALID_EVM, '31337')
    fireEvent.change(screen.getByLabelText('Send amount'), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: /Review/ }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Confirm send/ }))
    })
    await waitFor(() => {
      expect(screen.getByText('Preparing transaction')).toBeInTheDocument()
    })
  })

  it('unshield-xchain Confirm advances to the progress step', async () => {
    renderModal({ open: 'payment', shielded: 10_000_000n })
    completeRecipientStep(VALID_EVM, '31338')
    fireEvent.change(screen.getByLabelText('Send amount'), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: /Review/ }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Confirm send/ }))
    })
    await waitFor(() => {
      expect(screen.getByText('Preparing transaction')).toBeInTheDocument()
    })
  })

  it('an unshield-xchain record keeps the CCTP fee shown at review, so its receipt reports the full fee', async () => {
    const store = renderModal({ open: 'payment', shielded: 10_000_000n })
    completeRecipientStep(VALID_EVM, '31338')
    fireEvent.change(screen.getByLabelText('Send amount'), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: /Review/ }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Confirm send/ }))
    })
    await waitFor(() => {
      expect(store.get(txListAtom).some((r) => r.kind === 'unshield-xchain')).toBe(true)
    })
    const record = store.get(txListAtom).find((r) => r.kind === 'unshield-xchain') as TxRecord<'unshield-xchain'>
    expect(record.meta.cctpFee).toBe(cctpFastFeeForAmount(3_000_000n))
    expect(record.meta.cctpFee).toBeGreaterThan(0n)
  })

  it('the close button closes the modal', () => {
    const store = renderModal({ open: 'payment', shielded: 10_000_000n })
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(store.get(openModalAtom)).toBeNull()
  })

  it('Back on the amount step returns to the recipient step', () => {
    renderModal({ open: 'payment', shielded: 10_000_000n })
    completeRecipientStep(VALID_0ZK)
    // On the amount step now — go Back.
    fireEvent.click(screen.getByRole('button', { name: /Back/ }))
    // The recipient step keeps the address, shown as its shielded identity (full address in the button's name).
    expect(screen.getByRole('button', { name: `Shielded address, ${VALID_0ZK}. Edit address` })).toBeInTheDocument()
  })

  // The former `withdraw` variant (unshield to your own wallet) moved to the Shield/Unshield tabbed
  // modal — see ShieldModal.test.tsx's Unshield-tab coverage. SendModal is send-only now.

  describe('public send (an unshield) — fee planned at review', () => {
    // A quote with real per-proof fees, so showing the quote where the planned fee belongs would be visible.
    function withQuotedUnshieldFees(run: () => Promise<void> | void) {
      return async () => {
        const { unshield, crossChainUnshield } = hoistedFees.quote.fees
        hoistedFees.quote.fees.unshield = '1286550'
        hoistedFees.quote.fees.crossChainUnshield = '1500000'
        try {
          await run()
        } finally {
          hoistedFees.quote.fees.unshield = unshield
          hoistedFees.quote.fees.crossChainUnshield = crossChainUnshield
        }
      }
    }
    function enterPublicAmount(amount: string, chain = '31337') {
      const store = renderModal({ open: 'payment', shielded: 10_000_000n })
      completeRecipientStep(VALID_EVM, chain)
      fireEvent.change(screen.getByLabelText('Send amount'), { target: { value: amount } })
      return store
    }

    it('shows the fee the unshield\'s plan charges (change folded in), not the one-proof quote', withQuotedUnshieldFees(() => {
      hoistedCheck.result = { ...hoistedCheck.defaults(), fee: 2_118_648n }
      enterPublicAmount('5')
      expect(screen.getByText(/2\.118648/)).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: /Review/ }))
      expect(screen.getAllByText(/2\.118648/).length).toBeGreaterThan(0)
      expect(screen.getByText(/7\.118648/)).toBeInTheDocument() // 5 + the planned fee
      expect(screen.queryByText(/1\.28655/)).toBeNull()
    }))

    it('shows "Estimating fees…" on the amount step while the unshield is planned', withQuotedUnshieldFees(() => {
      hoistedCheck.result = { ...hoistedCheck.defaults(), fee: null, pending: true, blockReason: 'Checking your notes…' }
      enterPublicAmount('5')
      expect(screen.getByText(/Estimating fees…/)).toBeInTheDocument()
      expect(screen.queryByText(/1\.28655/)).toBeNull()
    }))

    it('shows the fee as "—" and holds Confirm with the planner\'s reason when the unshield can\'t be made', withQuotedUnshieldFees(() => {
      hoistedCheck.result = { ...hoistedCheck.defaults(), fee: null, error: 'Insufficient shielded balance for this transaction.', blockReason: 'Insufficient shielded balance for this transaction.' }
      enterPublicAmount('5')
      expect(screen.getByText('+ — FEE')).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: /Review/ }))
      expect(screen.getByText('Insufficient shielded balance for this transaction.')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Confirm send/ })).toBeDisabled()
      expect(screen.queryByText(/1\.28655/)).toBeNull()
    }))

    it('re-prices at the fresh quote and submits the reviewed total with its per-proof fee', withQuotedUnshieldFees(async () => {
      hoistedCheck.result = { ...hoistedCheck.defaults(), fee: 2_118_648n, priceAt: vi.fn(async () => 2_118_648n) }
      const store = enterPublicAmount('5')
      fireEvent.click(screen.getByRole('button', { name: /Review/ }))
      acknowledgeHighFee()
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Confirm send/ }))
      })
      await waitFor(() => expect(store.get(txListAtom).some((r) => r.kind === 'unshield-local')).toBe(true))
      expect(hoistedCheck.result.priceAt).toHaveBeenCalledWith(1_286_550n)
      const record = store.get(txListAtom).find((r) => r.kind === 'unshield-local') as TxRecord<'unshield-local'>
      expect(record.meta.broadcasterFeeAmount).toBe(2_118_648n)
      expect(record.meta.broadcasterFeePerProof).toBe(1_286_550n)
    }))

    it('a cross-chain unshield records its planned total and per-proof fee too', withQuotedUnshieldFees(async () => {
      hoistedCheck.result = { ...hoistedCheck.defaults(), fee: 1_527_000n, priceAt: vi.fn(async () => 1_527_000n) }
      const store = enterPublicAmount('3', '31338')
      fireEvent.click(screen.getByRole('button', { name: /Review/ }))
      acknowledgeHighFee()
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Confirm send/ }))
      })
      await waitFor(() => expect(store.get(txListAtom).some((r) => r.kind === 'unshield-xchain')).toBe(true))
      expect(hoistedCheck.result.priceAt).toHaveBeenCalledWith(1_500_000n)
      const record = store.get(txListAtom).find((r) => r.kind === 'unshield-xchain') as TxRecord<'unshield-xchain'>
      expect(record.meta.broadcasterFeeAmount).toBe(1_527_000n)
      expect(record.meta.broadcasterFeePerProof).toBe(1_500_000n)
    }))

    it('offers the unshield\'s Max from the SDK (one proof, one tree), not balance minus a fee', () => {
      hoistedCheck.result = { ...hoistedCheck.defaults(), maxInput: 5_832_098n }
      renderModal({ open: 'payment', shielded: 10_000_000n })
      completeRecipientStep(VALID_EVM, '31337')
      fireEvent.click(screen.getByRole('button', { name: /choose a portion/ }))
      fireEvent.click(screen.getByRole('menuitem', { name: 'Maximum' }))
      expect(screen.getByLabelText('Send amount')).toHaveValue('5.832098')
    })

    it('returns to Review with the fee-updated banner when the re-priced fee differs', withQuotedUnshieldFees(async () => {
      hoistedCheck.result = { ...hoistedCheck.defaults(), fee: 1_286_550n, priceAt: vi.fn(async () => 2_118_648n) }
      const store = enterPublicAmount('5')
      fireEvent.click(screen.getByRole('button', { name: /Review/ }))
      acknowledgeHighFee()
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Confirm send/ }))
      })
      await waitFor(() => expect(hoistedCheck.result.invalidate).toHaveBeenCalled())
      expect(store.get(txListAtom).some((r) => r.kind === 'unshield-local')).toBe(false)
      expect(screen.getByRole('button', { name: /Confirm send/ })).toBeInTheDocument()
      expect(screen.getByText(/fee changed/)).toBeInTheDocument()
    }))
  })

  describe('private send — split fee priced at review', () => {
    function reviewPrivateSend(amount = '3') {
      const store = renderModal({ open: 'payment', shielded: 10_000_000n })
      completeRecipientStep(VALID_0ZK)
      fireEvent.change(screen.getByLabelText('Send amount'), { target: { value: amount } })
      fireEvent.click(screen.getByRole('button', { name: /Review/ }))
      return store
    }

    // A quote with a real per-proof fee, so showing it where the plan's fee belongs would be visible.
    function withQuotedTransferFee(run: () => void) {
      const original = hoistedFees.quote.fees.transfer
      hoistedFees.quote.fees.transfer = '1286550'
      try {
        run()
      } finally {
        hoistedFees.quote.fees.transfer = original
      }
    }
    function enterPrivateAmount(amount: string) {
      renderModal({ open: 'payment', shielded: 10_000_000n })
      completeRecipientStep(VALID_0ZK)
      fireEvent.change(screen.getByLabelText('Send amount'), { target: { value: amount } })
    }

    it('shows "Estimating fees…" on the amount step until the plan prices it, not the one-proof quote first', () => {
      withQuotedTransferFee(() => {
        hoistedPlan.plan = { ...hoistedPlan.defaults(), fee: null, proofs: null, pending: true }
        enterPrivateAmount('3')
        expect(screen.getByText(/Estimating fees…/)).toBeInTheDocument()
        expect(screen.queryByText(/1\.28655/)).toBeNull()
      })
    })

    it('shows the planned fee on the amount step once it is priced', () => {
      withQuotedTransferFee(() => {
        hoistedPlan.plan = { ...hoistedPlan.defaults(), fee: 2_573_100n, proofs: 2 }
        enterPrivateAmount('3')
        expect(screen.getByText(/2\.5731/)).toBeInTheDocument()
        expect(screen.queryByText(/Estimating fees…/)).toBeNull()
      })
    })

    it('shows the fee as "—" on the amount step and at review when the send can\'t be priced', () => {
      withQuotedTransferFee(() => {
        hoistedPlan.plan = { ...hoistedPlan.defaults(), fee: null, proofs: null, error: 'Merge your notes, then try again.', remedy: 'merge-notes' }
        enterPrivateAmount('5')
        expect(screen.getByText('+ — FEE')).toBeInTheDocument()
        expect(screen.queryByText(/1\.28655/)).toBeNull()
        fireEvent.click(screen.getByRole('button', { name: /Review/ }))
        // Neither the fee nor the total can be known; the one-proof quote would suggest the send fits.
        expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(2)
        expect(screen.queryByText(/1\.28655/)).toBeNull()
        expect(screen.queryByText(/6\.28655/)).toBeNull()
      })
    })

    it('shows the planned split fee in the total, with no extra explanation', () => {
      hoistedPlan.plan = { ...hoistedPlan.defaults(), fee: 40_000n, proofs: 2 }
      reviewPrivateSend()
      // 3 USDC + 0.04 fee (two proofs at 0.02) is what leaves the balance — the fee speaks for itself.
      expect(screen.getByText(/3\.04/)).toBeInTheDocument()
      expect(screen.queryByText(/proofs/)).toBeNull()
    })

    it('holds Confirm while the fee is still being worked out', () => {
      hoistedPlan.plan = { ...hoistedPlan.defaults(), fee: null, proofs: null, pending: true }
      reviewPrivateSend()
      expect(screen.getByText(/Working out the fee/)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Confirm send/ })).toBeDisabled()
    })

    it('blocks Confirm with the planner\'s reason when the send can\'t be made', () => {
      hoistedPlan.plan = { ...hoistedPlan.defaults(), fee: null, proofs: null, error: 'Send a smaller amount for now.' }
      reviewPrivateSend()
      expect(screen.getByText('Send a smaller amount for now.')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Confirm send/ })).toBeDisabled()
    })

    it('offers "Merge notes" when the planner says the wallet is too fragmented, carrying the blocked send', () => {
      hoistedPlan.plan = { ...hoistedPlan.defaults(), fee: null, proofs: null, error: 'Merge your notes, then try again.', remedy: 'merge-notes' }
      const store = reviewPrivateSend()
      fireEvent.click(screen.getByRole('button', { name: 'Merge notes' }))
      expect(store.get(openModalAtom)).toBe('merge')
      expect(store.get(mergeIntentAtom)).toEqual({
        token: 'usdc',
        blocked: { kind: 'transfer-shielded', amount: 3_000_000n, recipient: VALID_0ZK, perProofFee: 0n },
      })
    })

    it('offers "Merge notes" on the error screen when the send failed for fragmentation', async () => {
      const store = reviewPrivateSend()
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Confirm send/ }))
      })
      await waitFor(() => expect(screen.getByText('Preparing transaction')).toBeInTheDocument())
      // The handler failed the build: too fragmented, fixable by merging.
      act(() => {
        store.set(txListAtom, store.get(txListAtom).map((r) =>
          r.kind === 'transfer-shielded'
            ? ({ ...r, executionState: 'failed', artifacts: { ...r.artifacts, error: { code: 'PRE_FLIGHT_REVERT', message: 'Merge your notes, then try again.', remedy: 'merge-notes' } } } as TxRecord)
            : r,
        ))
      })
      // Failed before anything was sent: the error step says where the USDC is (7A).
      expect(await screen.findByText(/Your USDC is still in your private balance\./)).toBeInTheDocument()
      fireEvent.click(await screen.findByRole('button', { name: 'Merge notes' }))
      expect(store.get(openModalAtom)).toBe('merge')
      expect(store.get(mergeIntentAtom)?.blocked?.kind).toBe('transfer-shielded')
    })

    it('a network error while the send was being built says nothing was sent, and where the USDC is', async () => {
      const store = reviewPrivateSend()
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Confirm send/ }))
      })
      await waitFor(() => expect(screen.getByText('Preparing transaction')).toBeInTheDocument())
      act(() => {
        store.set(txListAtom, store.get(txListAtom).map((r) =>
          r.kind === 'transfer-shielded'
            ? ({ ...r, stage: 'build-proof', executionState: 'failed', artifacts: { ...r.artifacts, error: { code: 'RPC_ERROR', message: 'x' } } } as TxRecord)
            : r,
        ))
      })
      expect(
        await screen.findByText('We hit an error talking to the chain before anything was sent. Try again. Your USDC is still in your private balance.'),
      ).toBeInTheDocument()
    })

    it('offers the fee-aware Max from the plan', () => {
      hoistedPlan.plan = { ...hoistedPlan.defaults(), maxInput: 9_960_000n }
      renderModal({ open: 'payment', shielded: 10_000_000n })
      completeRecipientStep(VALID_0ZK)
      fireEvent.click(screen.getByRole('button', { name: /choose a portion/ }))
      fireEvent.click(screen.getByRole('menuitem', { name: 'Maximum' }))
      expect(screen.getByLabelText('Send amount')).toHaveValue('9.96')
    })

    it('does not create a second record when Confirm is double-clicked (P0-7)', async () => {
      // Two clicks before React can disable Confirm — the synchronous submittingRef guard must make the second a no-op.
      // Each click awaits a fresh quote before submitting, so without it a fast double-click = two real spends.
      const store = reviewPrivateSend()
      const confirm = screen.getByRole('button', { name: /Confirm send/ })
      await act(async () => {
        fireEvent.click(confirm)
        fireEvent.click(confirm)
      })
      await waitFor(() => expect(store.get(txListAtom).some((r) => r.kind === 'transfer-shielded')).toBe(true))
      await act(async () => { await new Promise((r) => setTimeout(r, 50)) })
      expect(store.get(txListAtom).filter((r) => r.kind === 'transfer-shielded')).toHaveLength(1)
    })

    it('refuses a 0zk recipient that fails the strict checksum check — nothing is submitted', async () => {
      // WHY: the recipient step's regex is only a shape pre-filter; this check (bech32m checksum) at the funds-committing
      // boundary is what stops a typo'd 0zk — whose funds could never be recovered — from being sent to.
      vi.mocked(validateShieldedAddressStrict).mockResolvedValueOnce(false)
      const store = reviewPrivateSend()
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Confirm send/ }))
      })
      await waitFor(() => expect(screen.getByText(/not valid — double-check it for typos/)).toBeInTheDocument())
      expect(store.get(txListAtom).some((r) => r.kind === 'transfer-shielded')).toBe(false)
    })

    it('submits the reviewed total and the per-proof fee it was priced at', async () => {
      hoistedPlan.plan = { ...hoistedPlan.defaults(), fee: 0n, proofs: 1, priceAt: vi.fn(async () => 0n) }
      const store = reviewPrivateSend()
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Confirm send/ }))
      })
      await waitFor(() => expect(screen.getByText('Preparing transaction')).toBeInTheDocument())
      const record = store.get(txListAtom).find((r) => r.kind === 'transfer-shielded') as TxRecord<'transfer-shielded'>
      expect(record.meta.broadcasterFeeAmount).toBe(0n)
      expect(record.meta.broadcasterFeePerProof).toBe(0n)
      expect(hoistedPlan.plan.priceAt).toHaveBeenCalledOnce()
    })

    it('the completion screen shows the fee actually charged (the split total), not the one-proof quote', async () => {
      hoistedPlan.plan = { ...hoistedPlan.defaults(), fee: 40_000n, proofs: 2, priceAt: vi.fn(async () => 40_000n) }
      const store = reviewPrivateSend()
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Confirm send/ }))
      })
      await waitFor(() => expect(screen.getByText('Preparing transaction')).toBeInTheDocument())
      act(() => {
        store.set(txListAtom, store.get(txListAtom).map((r) =>
          r.kind === 'transfer-shielded' ? ({ ...r, executionState: 'completed', stage: 'hub-confirmed' } as TxRecord) : r,
        ))
      })
      // The quote's per-proof fee is 0 here; the record carries the 2-proof total the send was charged.
      await waitFor(() => expect(screen.getByText(/3\.04/)).toBeInTheDocument())
      expect(screen.getAllByText('0.04 USDC').length).toBeGreaterThan(0)
    })

    it('returns to Review with the fee-updated banner when the fee re-priced at submit differs', async () => {
      hoistedPlan.plan = { ...hoistedPlan.defaults(), fee: 0n, proofs: 1, priceAt: vi.fn(async () => 20_000n) }
      const store = reviewPrivateSend()
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Confirm send/ }))
      })
      expect(screen.getByText(/fee changed/)).toBeInTheDocument()
      expect(hoistedPlan.plan.invalidate).toHaveBeenCalledOnce()
      // Nothing was submitted.
      expect(store.get(txListAtom).some((r) => r.kind === 'transfer-shielded')).toBe(false)
    })
  })

  describe('the confirmation screen shows the figures its record carries (spec fixture)', () => {
    /** Submit a 10 USDC send, then settle its record with `meta` patched in, as a handler would. */
    async function sendAndSettle(recipient: string, chain: string | undefined, kind: TxRecord['kind'], meta: Record<string, unknown>) {
      const store = renderModal({ open: 'payment', shielded: 20_000_000n })
      completeRecipientStep(recipient, chain)
      fireEvent.change(screen.getByLabelText('Send amount'), { target: { value: '10' } })
      fireEvent.click(screen.getByRole('button', { name: /Review/ }))
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Confirm send/ }))
      })
      await waitFor(() => expect(store.get(txListAtom).some((r) => r.kind === kind)).toBe(true))
      act(() => {
        store.set(txListAtom, store.get(txListAtom).map((r) =>
          r.kind === kind ? ({ ...r, executionState: 'completed', stage: 'hub-confirmed', meta: { ...r.meta, ...meta } } as TxRecord) : r,
        ))
      })
      await waitFor(() => expect(screen.getByText('Total deducted')).toBeInTheDocument())
    }

    it('private send, charged as a 2-proof split: Fees 2F, Total amount + 2F (PS-2, PS-3)', async () => {
      hoistedPlan.plan = { ...hoistedPlan.defaults(), fee: F, proofs: 1, priceAt: vi.fn(async () => F) }
      await sendAndSettle(VALID_0ZK, undefined, 'transfer-shielded', { broadcasterFeeAmount: 2n * F })
      expect(headlineAmount()).toBe('10')
      expect(summaryRow('Fees')).toBe('2.000006 USDC')
      expect(summaryRow('Total deducted')).toBe('12.000006 USDC')
    })

    it('public send on the hub: Fees F, Total amount + F (UN-2, UN-3)', async () => {
      hoistedCheck.result = { ...hoistedCheck.defaults(), fee: F, priceAt: vi.fn(async () => F) }
      await sendAndSettle(VALID_EVM, '31337', 'unshield-local', { broadcasterFeeAmount: F })
      expect(headlineAmount()).toBe('10')
      expect(summaryRow('Fees')).toBe('1.000003 USDC')
      expect(summaryRow('Total deducted')).toBe('11.000003 USDC')
    })

    it('public send cross-chain: the amount step\'s fee caption is the relayer fee — the CCTP fee comes out of the amount (UN-2x)', () => {
      hoistedCheck.result = { ...hoistedCheck.defaults(), fee: F, priceAt: vi.fn(async () => F) }
      renderModal({ open: 'payment', shielded: 20_000_000n })
      completeRecipientStep(VALID_EVM, '31338')
      fireEvent.change(screen.getByLabelText('Send amount'), { target: { value: '10' } })
      expect(screen.getByText('+ $1.000003 FEE')).toBeInTheDocument()
    })

    it('public send cross-chain: the relayer fee, the CCTP fee from the amount (est.), Total amount + F (UN-2x, D2)', async () => {
      hoistedCheck.result = { ...hoistedCheck.defaults(), fee: F, priceAt: vi.fn(async () => F) }
      await sendAndSettle(VALID_EVM, '31338', 'unshield-xchain', { broadcasterFeeAmount: F, cctpFee: C })
      expect(summaryRow('Relayer fee')).toBe('1.000003 USDC')
      expect(summaryRow('CCTP fee (from amount)')).toBe('≈ 0.300007 USDC')
      expect(summaryRow('Total deducted')).toBe('11.000003 USDC')
      expect(screen.queryByText('Recipient received')).toBeNull()
    })

    it('public send cross-chain, delivered: "Recipient received" is the amount less Circle\'s actual fee (UN-4)', async () => {
      hoistedCheck.result = { ...hoistedCheck.defaults(), fee: F, priceAt: vi.fn(async () => F) }
      await sendAndSettle(VALID_EVM, '31338', 'unshield-xchain', { broadcasterFeeAmount: F, cctpFee: C_ACTUAL, cctpFeeIsEstimate: false })
      expect(summaryRow('Recipient received')).toBe('9.849999 USDC')
    })
  })

  describe('a send to your own private address (PS-7, D3)', () => {
    const OWN_0ZK = '0zk' + 'd'.repeat(40)
    function withOwnAddress(store: ReturnType<typeof renderModal>) {
      act(() => store.set(shieldedWalletsAtom, { 'rg-test': { id: 'rg-test', status: 'unlocked', shieldedAddress: OWN_0ZK } } as never))
    }

    it('is refused at the Recipient step — it would only pay the fee', () => {
      const store = renderModal({ open: 'payment', shielded: 20_000_000n })
      withOwnAddress(store)
      fireEvent.change(screen.getByLabelText('Recipient address'), { target: { value: OWN_0ZK } })
      expect(screen.getByText("That's your own private address")).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Enter address/ })).toHaveAttribute('aria-disabled', 'true')
    })

    it('is held at Review when a payment link points at it', () => {
      const store = renderModal({ open: 'payment', shielded: 20_000_000n, intent: { recipient: OWN_0ZK, amount: '3' } })
      withOwnAddress(store)
      expect(screen.getByText("That's your own private address — sending to yourself would only pay the fee.")).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Confirm send/ })).toBeDisabled()
    })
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

    it('a private send', () => withNoQuote(() => {
      renderModal({ open: 'payment', shielded: 20_000_000n })
      completeRecipientStep(VALID_0ZK)
      fireEvent.change(screen.getByLabelText('Send amount'), { target: { value: '3' } })
      expect(screen.getByText('Estimating fees…')).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: /Review/ }))
      expect(summaryRow('Fees')).toBe('—')
      expect(summaryRow('Total deducted')).toBe('—')
      expect(screen.getByText('Getting the relayer fee…')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Confirm send/ })).toBeDisabled()
    }))

    it('a public send — planned at a zero fee it would show "0.00"', () => withNoQuote(() => {
      hoistedCheck.result = { ...hoistedCheck.defaults(), fee: 0n, priceAt: vi.fn(async () => 0n) }
      renderModal({ open: 'payment', shielded: 20_000_000n })
      completeRecipientStep(VALID_EVM, '31337')
      fireEvent.change(screen.getByLabelText('Send amount'), { target: { value: '3' } })
      expect(screen.getByText('Estimating fees…')).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: /Review/ }))
      expect(summaryRow('Fees')).toBe('—')
      expect(summaryRow('Total deducted')).toBe('—')
      expect(screen.getByText('Getting the relayer fee…')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Confirm send/ })).toBeDisabled()
    }))
  })

  describe('the confirmation screen labels a payment the way Activity will (UN-7, D8)', () => {
    async function confirmPublicSend(recipient: string) {
      hoistedCheck.result = { ...hoistedCheck.defaults(), fee: F, priceAt: vi.fn(async () => F) }
      const store = renderModal({ open: 'payment', shielded: 20_000_000n, evm: VALID_EVM })
      completeRecipientStep(recipient, '31337')
      fireEvent.change(screen.getByLabelText('Send amount'), { target: { value: '10' } })
      fireEvent.click(screen.getByRole('button', { name: /Review/ }))
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Confirm send/ }))
      })
      await waitFor(() => expect(store.get(txListAtom).some((r) => r.kind === 'unshield-local')).toBe(true))
      act(() => {
        store.set(txListAtom, store.get(txListAtom).map((r) =>
          r.kind === 'unshield-local' ? ({ ...r, executionState: 'completed', stage: 'hub-confirmed' } as TxRecord) : r,
        ))
      })
      await waitFor(() => expect(screen.getByText('Total deducted')).toBeInTheDocument())
    }

    it('to your own connected wallet: an unshield, as its Activity row and receipt say', async () => {
      await confirmPublicSend(VALID_EVM)
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('USDC unshield confirmed')
    })

    it('to anyone else: a send', async () => {
      await confirmPublicSend('0x' + 'b'.repeat(40))
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('USDC sent successfully')
    })
  })

  describe('Review, the confirmation screen and the Activity receipt show the same figures (G-1, G-2)', () => {
    const ROWS = { fees: 'Fees', total: 'Total deducted' }
    /** Review a 10 USDC send, confirm it, settle its record as submitted, and read each surface's figures. */
    async function figuresOnEverySurface(recipient: string, chain: string | undefined, kind: TxRecord['kind'], rows: Record<string, string> = ROWS) {
      const store = renderModal({ open: 'payment', shielded: 20_000_000n })
      completeRecipientStep(recipient, chain)
      fireEvent.change(screen.getByLabelText('Send amount'), { target: { value: '10' } })
      fireEvent.click(screen.getByRole('button', { name: /Review/ }))
      const review = readFigures(rows)
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Confirm send/ }))
      })
      await waitFor(() => expect(store.get(txListAtom).some((r) => r.kind === kind)).toBe(true))
      act(() => {
        store.set(txListAtom, store.get(txListAtom).map((r) =>
          r.kind === kind ? ({ ...r, executionState: 'completed', stage: 'hub-confirmed' } as TxRecord) : r,
        ))
      })
      await waitFor(() => expect(screen.getByText('Total deducted')).toBeInTheDocument())
      const confirm = readFigures(rows)
      const record = store.get(txListAtom).find((r) => r.kind === kind)!
      cleanup()
      render(<ActivityReceipt record={record} open onClose={vi.fn()} />)
      const receipt = readFigures(rows)
      return { review, confirm, receipt }
    }

    it('private send, planned as a 2-proof split', async () => {
      hoistedPlan.plan = { ...hoistedPlan.defaults(), fee: 2n * F, proofs: 2, priceAt: vi.fn(async () => 2n * F) }
      const { review, confirm, receipt } = await figuresOnEverySurface(VALID_0ZK, undefined, 'transfer-shielded')
      expect(review).toEqual({ headline: '10', fees: '2.000006 USDC', total: '12.000006 USDC' })
      expect(confirm).toEqual(review)
      expect(receipt).toEqual(review)
    })

    it('public send on the hub', async () => {
      hoistedCheck.result = { ...hoistedCheck.defaults(), fee: F, priceAt: vi.fn(async () => F) }
      const { review, confirm, receipt } = await figuresOnEverySurface(VALID_EVM, '31337', 'unshield-local')
      expect(review).toEqual({ headline: '10', fees: '1.000003 USDC', total: '11.000003 USDC' })
      expect(confirm).toEqual(review)
      expect(receipt).toEqual(review)
    })

    it('public send cross-chain', async () => {
      hoistedCheck.result = { ...hoistedCheck.defaults(), fee: F, priceAt: vi.fn(async () => F) }
      const { review, confirm, receipt } = await figuresOnEverySurface(VALID_EVM, '31338', 'unshield-xchain', { fees: 'Relayer fee', cctp: 'CCTP fee (from amount)', total: 'Total deducted' })
      // The relayer fee; the CCTP estimate (2 bps of 10 = 0.002) on its own row; the total deducted is amount + relayer fee.
      expect(review).toEqual({ headline: '10', fees: '1.000003 USDC', cctp: '0.002 USDC', total: '11.000003 USDC' })
      expect(confirm).toEqual(review)
      expect(receipt).toEqual(review)
    })
  })
})
