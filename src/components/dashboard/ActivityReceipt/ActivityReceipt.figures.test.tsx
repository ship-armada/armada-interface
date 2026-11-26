// ABOUTME: Pins the money figures the Activity receipt shows for every tx kind and variant, using the distinct non-zero
// ABOUTME: fee fixture from specs/TX_VALUES.md, row by row (headline, Fees, Total / You received / net).

import { describe, it, expect, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { ActivityReceipt } from './ActivityReceipt'
import type { TxKind, TxRecord } from '@/lib/tx/types'
import { A, C, C_ACTUAL, F, FOLD, G, P, txRecord } from '@/test/fixtures/txValues'
import { headlineAmount, summaryRow } from '@/test/summaryRows'
import styles from './ActivityReceipt.module.css'

const RELAYER_0ZK = '0zk' + 'b'.repeat(64)
const RECIPIENT_0ZK = '0zk' + 'c'.repeat(64)
const RECIPIENT_EVM = '0x1234567890abcdef1234567890abcdef12345678'

function showReceipt<K extends TxKind>(kind: K, meta: Record<string, unknown>, overrides: Partial<TxRecord> = {}) {
  render(<ActivityReceipt record={txRecord(kind, meta, overrides)} open onClose={vi.fn()} />)
}

const spendMeta = (fee: bigint, extra: Record<string, unknown> = {}) => ({
  amount: A, broadcasterFeeAmount: fee, broadcasterFeePerProof: F, broadcasterShieldedAddress: RELAYER_0ZK, ...extra,
})

describe('<ActivityReceipt> figures (spec fixture)', () => {
  describe('shield', () => {
    it('gasless: amount, relayer + protocol fee, and the net received (SH-1…SH-3)', () => {
      showReceipt('shield', { amount: A, fromChainId: 31337, useGasless: true, feeAmount: F, protocolFee: P })
      expect(headlineAmount()).toBe('10')
      expect(summaryRow('Fees')).toBe('1.020014 USDC')
      expect(summaryRow('You received')).toBe('8.979986 USDC')
    })

    it('direct: the protocol fee alone (SH-2, SH-3)', () => {
      showReceipt('shield', { amount: A, fromChainId: 31337, protocolFee: P })
      expect(summaryRow('Fees')).toBe('0.020011 USDC')
      expect(summaryRow('You received')).toBe('9.979989 USDC')
    })

    it('a record written before the protocol fee was stored shows no fee', () => {
      showReceipt('shield', { amount: A, fromChainId: 31337 })
      expect(summaryRow('Fees')).toBe('—')
      expect(summaryRow('You received')).toBe('10.00 USDC')
    })
  })

  describe('shield-xchain', () => {
    it('settled: relayer + protocol + the actual CCTP fee (SH-13, SH-14)', () => {
      showReceipt('shield-xchain', {
        amount: A, fromChainId: 31338, useGasless: true, feeAmount: F, protocolFee: P, cctpFee: C_ACTUAL,
      })
      expect(headlineAmount()).toBe('10')
      expect(summaryRow('Fees')).toBe('1.170015 USDC')
      expect(summaryRow('You received')).toBe('8.829985 USDC')
    })

    it('pending, with the CCTP estimate stored at submit: Fees and the net marked as estimates (SH-15, G-5)', () => {
      showReceipt(
        'shield-xchain',
        { amount: A, fromChainId: 31338, useGasless: true, feeAmount: F, protocolFee: P, cctpFee: C, cctpFeeIsEstimate: true },
        { executionState: 'active' },
      )
      expect(summaryRow('Fees')).toBe('≈ 1.320021 USDC')
      expect(summaryRow("You'll receive")).toBe('≈ 8.679979 USDC')
    })

    it('pending, written before the CCTP estimate was stored at submit: the fee leaves it out', () => {
      showReceipt(
        'shield-xchain',
        { amount: A, fromChainId: 31338, useGasless: true, feeAmount: F, protocolFee: P },
        { executionState: 'active' },
      )
      expect(summaryRow('Fees')).toBe('1.020014 USDC')
      expect(summaryRow("You'll receive")).toBe('8.979986 USDC')
    })
  })

  describe('transfer-shielded', () => {
    it.each([
      ['normal', F, '1.000003 USDC', '11.000003 USDC'],
      ['split into 2 proofs', 2n * F, '2.000006 USDC', '12.000006 USDC'],
      ['fold-in', F + FOLD, '1.12346 USDC', '11.12346 USDC'],
    ])('%s: Fees = the relayer fee paid, Total = amount + fee (PS-1…PS-3)', (_variant, fee, fees, total) => {
      showReceipt('transfer-shielded', spendMeta(fee, { recipient: RECIPIENT_0ZK }))
      expect(headlineAmount()).toBe('10')
      expect(summaryRow('Fees')).toBe(fees)
      expect(summaryRow('Total deducted')).toBe(total)
    })
  })

  describe('transfer-shielded-received', () => {
    it('the amount received — no Fees row, and no Total repeating it (PS-10, PS-11)', () => {
      showReceipt('transfer-shielded-received', { amount: A }, { stage: 'observed' } as Partial<TxRecord>)
      expect(headlineAmount()).toBe('10')
      expect(screen.queryByText('Fees')).toBeNull()
      expect(screen.queryByText('Total')).toBeNull()
    })

    it('an anonymous sender: no From row, and no empty recipient row (PS-13)', () => {
      showReceipt('transfer-shielded-received', { amount: A }, { stage: 'observed' } as Partial<TxRecord>)
      expect(screen.queryByText('From')).toBeNull()
      expect(screen.queryByText('To recipient')).toBeNull()
    })

    it('a sender who disclosed their address is shown as From, and the memo they attached (PS-13, PS-14)', () => {
      showReceipt(
        'transfer-shielded-received', { amount: A, senderShieldedAddress: RECIPIENT_0ZK, memoText: 'Rent for May' },
        { stage: 'observed' } as Partial<TxRecord>,
      )
      expect(summaryRow('From')).toBe('0zkcccccccc...cccccc')
      expect(summaryRow('Memo')).toBe('Rent for May')
    })
  })

  describe('unshield', () => {
    it('local: Fees = the relayer fee, Total = amount + fee (UN-1…UN-3)', () => {
      showReceipt('unshield-local', spendMeta(F, { recipient: RECIPIENT_EVM }))
      expect(headlineAmount()).toBe('10')
      expect(summaryRow('Fees')).toBe('1.000003 USDC')
      expect(summaryRow('Total deducted')).toBe('11.000003 USDC')
    })

    it('cross-chain: the relayer fee, the CCTP fee taken from the amount (est.), Total = amount + relayer fee (UN-2x, D2)', () => {
      showReceipt('unshield-xchain', spendMeta(F, { recipient: RECIPIENT_EVM, toChainId: 31338, cctpFee: C, cctpFeeIsEstimate: true }), {
        stage: 'client-mint-confirmed',
      } as Partial<TxRecord>)
      expect(summaryRow('Relayer fee')).toBe('1.000003 USDC')
      expect(summaryRow('CCTP fee (from amount)')).toBe('≈ 0.300007 USDC')
      expect(summaryRow('Total deducted')).toBe('11.000003 USDC')
      expect(screen.queryByText('Fees')).toBeNull()
    })

    it('cross-chain, written before the CCTP fee was stored: the relayer fee alone', () => {
      showReceipt('unshield-xchain', spendMeta(F, { recipient: RECIPIENT_EVM, toChainId: 31338 }), {
        stage: 'client-mint-confirmed',
      } as Partial<TxRecord>)
      expect(summaryRow('Fees')).toBe('1.000003 USDC')
      expect(summaryRow('Total deducted')).toBe('11.000003 USDC')
    })
  })

  describe('yield', () => {
    it.each([
      ['normal', F, '1.000003 USDC', '11.000003 USDC'],
      ['fold-in', F + FOLD, '1.12346 USDC', '11.12346 USDC'],
    ])('deposit, %s: Fees and the total deducted from the balance (YD-1…YD-3)', (_variant, fee, fees, total) => {
      showReceipt('yield-deposit', spendMeta(fee))
      expect(headlineAmount()).toBe('10')
      expect(summaryRow('Fees')).toBe(fees)
      expect(summaryRow('Total deducted from balance')).toBe(total)
    })

    it('withdraw: the redeemed gross, the fee skimmed from it, and the net received (YD-10…YD-12)', () => {
      showReceipt('yield-withdraw', { amount: G, shares: 9_523_809n, broadcasterFeeAmount: F, broadcasterShieldedAddress: RELAYER_0ZK })
      expect(headlineAmount()).toBe('9.999999')
      expect(summaryRow('Fees')).toBe('1.000003 USDC')
      expect(summaryRow('Received into shielded balance')).toBe('8.999996 USDC')
    })
  })

  describe('yield-withdraw, unreconciled', () => {
    it('the typed amount and its net read as estimates (YD-10, G-5)', () => {
      showReceipt('yield-withdraw', { amount: A, shares: 1n, broadcasterFeeAmount: F, broadcasterShieldedAddress: RELAYER_0ZK, amountIsEstimate: true })
      expect(summaryRow('Received into shielded balance')).toBe('≈ 8.999997 USDC')
    })
  })

  describe('consolidate', () => {
    it('the fee is the headline, the Fees and the Total (MG-1, MG-2)', () => {
      showReceipt('consolidate', {
        amount: 0n, tokenAddress: '0xusdc', tokenSymbol: 'USDC', broadcasterFeeAmount: 2n * F,
        broadcasterFeePerProof: F, broadcasterShieldedAddress: RELAYER_0ZK, notesMerged: 11, notesCreated: 2,
      })
      expect(headlineAmount()).toBe('2.000006')
      expect(summaryRow('Fees')).toBe('2.000006 USDC')
      expect(summaryRow('Total')).toBe('2.000006 USDC')
    })
  })

  describe('non-settled (G-9)', () => {
    const reverted = { executionState: 'failed', artifacts: { error: { code: 'TX_REVERTED', message: 'Reverted' } } } as Partial<TxRecord>
    const cancelled = { executionState: 'cancelled', artifacts: { error: { code: 'CANCELLED', message: 'Cancelled' } } } as Partial<TxRecord>

    it('a failed send moved nothing: no Fees or Total', () => {
      showReceipt('transfer-shielded', spendMeta(F, { recipient: RECIPIENT_0ZK }), reverted)
      expect(summaryRow('Fees')).toBe('—')
      expect(summaryRow('Total deducted')).toBe('—')
    })

    it('a cancelled shield moved nothing: no Fees or "You\'ll receive"', () => {
      showReceipt('shield', { amount: A, fromChainId: 31337, useGasless: true, feeAmount: F, protocolFee: P }, cancelled)
      expect(summaryRow('Fees')).toBe('—')
      expect(summaryRow("You'll receive")).toBe('—')
    })

    it('a reverted direct-path shield admits the network fee was spent (7D)', () => {
      showReceipt('shield', { amount: A, fromChainId: 31337, protocolFee: P }, reverted)
      expect(screen.getByText(/the network fee was spent/)).toBeInTheDocument()
    })

    it('a failed vault deposit moved nothing', () => {
      showReceipt('yield-deposit', spendMeta(F), reverted)
      expect(summaryRow('Fees')).toBe('—')
      expect(summaryRow('Total deducted from balance')).toBe('—')
    })

    it('a failed merge moved nothing', () => {
      showReceipt('consolidate', { ...spendMeta(2n * F), amount: 0n, tokenAddress: '0xusdc', tokenSymbol: 'USDC' }, reverted)
      expect(summaryRow('Fees')).toBe('—')
      expect(summaryRow('Total')).toBe('—')
    })

    it('a cross-chain unshield whose delivery failed after the burn still shows what was charged', () => {
      showReceipt('unshield-xchain', spendMeta(F, { recipient: RECIPIENT_EVM, toChainId: 31338, cctpFee: C }), {
        ...reverted, stagesCompleted: ['build-proof', 'submit-relayer', 'hub-burn-confirmed'],
      } as Partial<TxRecord>)
      expect(summaryRow('Relayer fee')).toBe('1.000003 USDC')
      expect(summaryRow('Total deducted')).toBe('11.000003 USDC')
    })

    it('an expired send may still have settled: its figures stay', () => {
      showReceipt('transfer-shielded', spendMeta(F, { recipient: RECIPIENT_0ZK }), { executionState: 'expired' })
      expect(summaryRow('Fees')).toBe('1.000003 USDC')
    })

    // The headline amount element (the classes carry the outcome, so the module's own keys are asserted).
    const headline = () => screen.getByRole('heading', { level: 1 }).nextElementSibling!.firstElementChild as HTMLElement
    const STRUCK_FAILED = styles.amountValueFailed ?? 'amountValueFailed'
    const STRUCK_CANCELLED = styles.amountValueCancelled ?? 'amountValueCancelled'

    it('a failed or cancelled receipt strikes its headline amount — nothing settled', () => {
      showReceipt('transfer-shielded', spendMeta(F, { recipient: RECIPIENT_0ZK }), reverted)
      expect(headline()).toHaveClass(STRUCK_FAILED)
      cleanup()
      showReceipt('shield', { amount: A, fromChainId: 31337, useGasless: true, feeAmount: F, protocolFee: P }, cancelled)
      expect(headline()).toHaveClass(STRUCK_CANCELLED)
    })

    it('an expired (unknown-outcome) receipt does not strike its amount — it may still have gone through', () => {
      showReceipt('transfer-shielded', spendMeta(F, { recipient: RECIPIENT_0ZK }), { executionState: 'expired' })
      expect(headline()).not.toHaveClass(STRUCK_FAILED)
      expect(headline()).not.toHaveClass(STRUCK_CANCELLED)
    })
  })
})
