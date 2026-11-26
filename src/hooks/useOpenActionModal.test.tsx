// ABOUTME: Tests useOpenActionModal — the one way into a flow: connect when disconnected, sign in when locked (the card's inline
// ABOUTME: sign-in, with the action queued to resume after unlock), straight in when unlocked; and useContinueWithWallet's queued continue.

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { Provider, createStore } from 'jotai'
import { useContinueWithWallet, useOpenActionModal } from './useOpenActionModal'
import { openModalAtom, signInResumeAtom, signInStatusAtom } from '@/state/ui'
import { activeShieldedWalletIdAtom, evmAddressAtom, shieldedWalletsAtom } from '@/state/wallet'
import type { ShieldedWalletState } from '@/lib/shielded/wallet'

const openConnectModal = vi.fn()
const startSignIn = vi.fn()
const WALLET = '0x00000000000000000000000000000000000000a1'

vi.mock('@/hooks/useSignIn', () => ({ useSignIn: () => ({ start: startSignIn, submitting: false, error: null }) }))

let isConnected = false

vi.mock('wagmi', () => ({
  useAccount: () => ({ isConnected }),
}))

vi.mock('@rainbow-me/rainbowkit', () => ({
  useConnectModal: () => ({ openConnectModal }),
}))

function setup(status: 'locked' | 'unlocked' | 'missing') {
  const store = createStore()
  // useWallet mirrors the connected address into evmAddressAtom; signIn() reads it from there.
  if (isConnected) store.set(evmAddressAtom, WALLET)
  if (status !== 'missing') {
    store.set(shieldedWalletsAtom, { w1: { id: 'w1', status } as ShieldedWalletState })
    store.set(activeShieldedWalletIdAtom, 'w1')
  }
  const hook = renderHook(() => useOpenActionModal(), {
    wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
  })
  return { store, ...hook }
}

describe('useOpenActionModal', () => {
  beforeEach(() => {
    isConnected = false
    openConnectModal.mockClear()
    startSignIn.mockClear()
  })

  it('opens the flow straight away when connected and signed in', () => {
    isConnected = true
    const { store, result } = setup('unlocked')
    act(() => result.current('payment'))
    expect(openConnectModal).not.toHaveBeenCalled()
    expect(store.get(openModalAtom)).toBe('payment')
  })

  it('when connected but locked, signs in with the flow queued to resume after unlock', () => {
    isConnected = true
    const { store, result } = setup('locked')
    act(() => result.current('shield'))
    expect(startSignIn).toHaveBeenCalledTimes(1)
    expect(store.get(openModalAtom)).toBeNull()
    expect(store.get(signInResumeAtom)).toBe('shield')
  })

  it('a first visit (no wallet on this device) signs in the same way', () => {
    isConnected = true
    const { store, result } = setup('missing')
    act(() => result.current('request'))
    expect(startSignIn).toHaveBeenCalledTimes(1)
    expect(store.get(signInResumeAtom)).toBe('request')
  })

  it("with no flow, just signs in (the sign-in card's button)", () => {
    isConnected = true
    const { store, result } = setup('locked')
    act(() => result.current())
    expect(startSignIn).toHaveBeenCalledTimes(1)
    expect(store.get(signInResumeAtom)).toBeNull()
  })

  it('when disconnected, connects first — then asks for the signature once the wallet connects (no second click)', () => {
    const { store, result, rerender } = setup('locked')
    act(() => result.current('yield-withdraw'))
    expect(openConnectModal).toHaveBeenCalled()
    expect(startSignIn).not.toHaveBeenCalled()

    // wagmi reports the connection a render before useWallet (an App-level effect, run after its children's)
    // mirrors the address into evmAddressAtom, which signIn() needs — signing then would fail at once.
    isConnected = true
    rerender()
    expect(startSignIn).not.toHaveBeenCalled()

    act(() => store.set(evmAddressAtom, WALLET))

    expect(startSignIn).toHaveBeenCalledTimes(1)
    expect(store.get(signInResumeAtom)).toBe('yield-withdraw')
  })

  it('when disconnected but already signed in (a restored wallet), opens the flow once the wallet connects', () => {
    const { store, result, rerender } = setup('unlocked')
    act(() => result.current('shield'))
    expect(store.get(openModalAtom)).toBeNull()

    isConnected = true
    rerender()
    act(() => store.set(evmAddressAtom, WALLET))

    expect(store.get(openModalAtom)).toBe('shield')
    expect(startSignIn).not.toHaveBeenCalled()
  })

  it('a wallet that connects without a tap (a page-load reconnect) never asks for a signature by itself', () => {
    const { store, rerender } = setup('locked')
    isConnected = true
    rerender()
    act(() => store.set(evmAddressAtom, WALLET))
    expect(startSignIn).not.toHaveBeenCalled()
  })
})

describe('useContinueWithWallet', () => {
  beforeEach(() => {
    isConnected = true
    startSignIn.mockClear()
  })

  function setupContinue() {
    const store = createStore()
    store.set(evmAddressAtom, WALLET)
    store.set(shieldedWalletsAtom, { w1: { id: 'w1', status: 'locked' } as ShieldedWalletState })
    store.set(activeShieldedWalletIdAtom, 'w1')
    const action = vi.fn()
    const hook = renderHook(({ active }: { active: boolean }) => useContinueWithWallet(action, active), {
      initialProps: { active: true },
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    })
    const unlock = () => act(() => store.set(shieldedWalletsAtom, { w1: { id: 'w1', status: 'unlocked' } as ShieldedWalletState }))
    const attempt = (error: string | null) => {
      act(() => store.set(signInStatusAtom, { submitting: true, error: null }))
      act(() => store.set(signInStatusAtom, { submitting: false, error }))
    }
    return { store, action, unlock, attempt, ...hook }
  }

  it('signs in, then continues once the wallet unlocks', () => {
    const { result, action, unlock } = setupContinue()
    act(() => result.current())
    expect(startSignIn).toHaveBeenCalledTimes(1)
    expect(action).not.toHaveBeenCalled()
    unlock()
    expect(action).toHaveBeenCalledTimes(1)
  })

  it('drops the continue when the sign-in is declined, so a later sign-in from elsewhere does not run it', () => {
    const { result, action, unlock, attempt } = setupContinue()
    act(() => result.current())
    attempt('Declined in wallet')
    unlock()
    expect(action).not.toHaveBeenCalled()
  })

  it('drops the continue when the flow closes before the wallet unlocks', () => {
    const { result, action, unlock, rerender } = setupContinue()
    act(() => result.current())
    rerender({ active: false })
    unlock()
    expect(action).not.toHaveBeenCalled()
  })
})
