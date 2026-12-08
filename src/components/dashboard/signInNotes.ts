// ABOUTME: The locked balance card's sign-in copy — the button label (Connect wallet / Sign in / waiting) and the one line under
// ABOUTME: it: a failed sign-in, the first-time two-signature note, a pay link waiting on sign-in, or why the wallet locked.

import type { LockReason, PaymentIntent } from '@/state/ui'
import { shortAddress } from '@/lib/address'
import { formatUsdcAmount, parseUsdcInput } from '@/lib/format'

/** The EVM wallet: none yet, wagmi restoring the last session, or connected. */
export type SignInConnection = 'disconnected' | 'reconnecting' | 'connected'

/** The line under the button; `error` is a failed sign-in (announced as an alert). */
export interface SignInNote {
  text: string
  tone: 'muted' | 'error'
}

/** The first sign-in for an address on this device double-signs (the determinism check). */
export const FIRST_SIGN_IN_NOTE = "First time on this device? We'll ask for two signatures to confirm your wallet is compatible."

/** The button: connect first with no wallet, else sign in; busy while wagmi reconnects or the wallet prompt is open. */
export function signInButtonLabel(connection: SignInConnection, submitting: boolean): string {
  if (connection === 'reconnecting') return 'Reconnecting…'
  if (submitting) return 'Waiting for signature…'
  return connection === 'connected' ? 'Sign in' : 'Connect wallet'
}

/** Why the wallet locked; null when it wasn't an auto-lock / "Lock now" (or hasn't locked). */
export function lockNoteFor(reason: LockReason | null, autoLockMinutes: number): string | null {
  switch (reason) {
    case 'idle':
      return `Locked after ${autoLockMinutes} minutes of inactivity.`
    case 'hidden':
      return 'Locked while the tab was in the background.'
    case 'manual':
      return 'You locked Armada.'
    default:
      return null
  }
}

/** A pay link waiting on sign-in ("Sign in to pay 25.00 USDC to 0zk1…"); null without one. */
export function payNoteFor(intent: PaymentIntent | null): string | null {
  if (!intent) return null
  const to = shortAddress(intent.recipient)
  if (!intent.amount) return `Sign in to pay ${to}`
  return `Sign in to pay ${formatUsdcAmount(parseUsdcInput(intent.amount).value)} USDC to ${to}`
}

/**
 * The one line under the button, most pressing first: a failed sign-in; while the prompt is open on a first sign-in, the
 * two-signature note (so the second prompt isn't a surprise); a pay link waiting; why it locked; else the two-signature
 * note ahead of a first sign-in. Null when there's nothing to say.
 */
export function signInNoteFor(input: {
  error: string | null
  submitting: boolean
  firstTimeOnDevice: boolean
  payNote: string | null
  lockNote: string | null
}): SignInNote | null {
  if (input.error) return { text: input.error, tone: 'error' }
  if (input.submitting && input.firstTimeOnDevice) return { text: FIRST_SIGN_IN_NOTE, tone: 'muted' }
  const context = input.payNote ?? input.lockNote ?? (input.firstTimeOnDevice ? FIRST_SIGN_IN_NOTE : null)
  return context ? { text: context, tone: 'muted' } : null
}
