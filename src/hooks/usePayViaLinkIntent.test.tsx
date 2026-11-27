// ABOUTME: Tests for usePayViaLinkIntent — a waiting pay link opens Send only once the wallet is unlocked and its balance is
// ABOUTME: known (not mid first sync), so the payer never lands on an unknown balance.

import { describe, it, expect, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { Provider, createStore } from 'jotai'
import { usePayViaLinkIntent } from './usePayViaLinkIntent'
import { openModalAtom, paymentIntentAtom } from '@/state/ui'
import { shieldedUsdcAtom } from '@/state/wallet'

vi.mock('@/hooks/useShieldedWallet', () => ({ useShieldedWallet: () => ({ state: { status: 'unlocked' } }) }))
vi.mock('@/lib/payViaLink', () => ({ readPendingPayViaLink: () => null }))

describe('usePayViaLinkIntent', () => {
  it('waits for the balance before opening Send', () => {
    const store = createStore()
    store.set(paymentIntentAtom, { recipient: '0zk1abc', amount: '5' })
    renderHook(() => usePayViaLinkIntent(), { wrapper: ({ children }) => <Provider store={store}>{children}</Provider> })
    expect(store.get(openModalAtom)).toBeNull()
    act(() => store.set(shieldedUsdcAtom, 10_000_000n))
    expect(store.get(openModalAtom)).toBe('payment')
  })
})
