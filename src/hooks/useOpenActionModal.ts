// ABOUTME: useOpenActionModal — connects the wallet when there's none, signs in when locked (useSignIn), then opens the requested
// ABOUTME: flow; plus useContinueWithWallet, which lets a flow browsed while locked sign in at Review / Create link and continue.

import { useCallback, useEffect, useRef } from 'react'
import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { useAccount } from 'wagmi'
import { useConnectModal } from '@rainbow-me/rainbowkit'
import { openModalAtom, signInAwaitingConnectAtom, signInResumeAtom, signInStatusAtom, type ActionModalKind } from '@/state/ui'
import { evmAddressAtom, shieldedWalletAtom } from '@/state/wallet'
import { useSignIn } from '@/hooks/useSignIn'

/**
 * Returns `open(kind?)`. With a `kind`, it opens that flow — after connecting and/or signing in as needed (the flow is
 * queued in `signInResumeAtom`, which `useSignIn` opens on success). With no `kind` it just signs in (the locked balance
 * card's button, the header's Connect wallet). While waiting for a wallet to connect it carries on once wagmi reports one — so connecting and signing
 * are one click; a wallet that reconnects on its own (page load) is never asked to sign.
 */
export function useOpenActionModal() {
  const { isConnected } = useAccount()
  const { openConnectModal } = useConnectModal()
  const unlocked = useAtomValue(shieldedWalletAtom).status === 'unlocked'
  const evmAddress = useAtomValue(evmAddressAtom)
  const setOpenModal = useSetAtom(openModalAtom)
  const [resume, setResume] = useAtom(signInResumeAtom)
  const [awaitingConnect, setAwaitingConnect] = useAtom(signInAwaitingConnectAtom)
  const { start: startSignIn } = useSignIn()

  // Connected after a tap with no wallet: open the queued flow if already signed in (a restored wallet), else sign in.
  // Waits for `evmAddressAtom` too: wagmi reports the connection a render before useWallet (an App-level effect, run
  // after this one) mirrors the address there, and signIn() reads it from the atom — so it would fail without a prompt.
  useEffect(() => {
    if (!isConnected || !evmAddress || !awaitingConnect) return
    setAwaitingConnect(false)
    if (unlocked) {
      if (resume) setOpenModal(resume)
      setResume(null)
      return
    }
    void startSignIn()
  }, [isConnected, evmAddress, awaitingConnect, unlocked, resume, setAwaitingConnect, setOpenModal, setResume, startSignIn])

  return useCallback(
    (kind?: ActionModalKind) => {
      if (!isConnected) {
        setResume(kind ?? null)
        setAwaitingConnect(true)
        openConnectModal?.()
        return
      }
      if (!unlocked) {
        setResume(kind ?? null)
        void startSignIn()
        return
      }
      if (kind) setOpenModal(kind)
    },
    [isConnected, unlocked, openConnectModal, setOpenModal, setResume, setAwaitingConnect, startSignIn],
  )
}

/**
 * Run `action` now when the shielded wallet is unlocked. Otherwise connect (RainbowKit) and sign in,
 * then run the latest `action` once unlock lands — so a flow can stay on its amount step and continue
 * at Review / Create link. The ref is refreshed every render so the callback sees the unlocked wallet.
 * The queued continue is dropped when the flow closes (`active` false) or a sign-in attempt ends still
 * locked (declined / failed), so a later sign-in from anywhere else doesn't run it.
 */
export function useContinueWithWallet(action: () => void, active: boolean): () => void {
  const unlocked = useAtomValue(shieldedWalletAtom).status === 'unlocked'
  const signInSubmitting = useAtomValue(signInStatusAtom).submitting
  const openActionModal = useOpenActionModal()
  const actionRef = useRef(action)
  const pendingRef = useRef(false)
  const wasSubmittingRef = useRef(signInSubmitting)
  actionRef.current = action

  useEffect(() => {
    if (!unlocked || !pendingRef.current) return
    pendingRef.current = false
    actionRef.current()
  }, [unlocked])

  useEffect(() => {
    if (!active) pendingRef.current = false
  }, [active])

  useEffect(() => {
    if (wasSubmittingRef.current && !signInSubmitting && !unlocked) pendingRef.current = false
    wasSubmittingRef.current = signInSubmitting
  }, [signInSubmitting, unlocked])

  return useCallback(() => {
    if (unlocked) {
      pendingRef.current = false
      actionRef.current()
      return
    }
    pendingRef.current = true
    openActionModal()
  }, [unlocked, openActionModal])
}
