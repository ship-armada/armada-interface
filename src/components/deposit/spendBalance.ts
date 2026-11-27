// ABOUTME: The spend amount steps (Send, Earn, the Unshield tab) while the shielded balance isn't known: locked, or the first
// ABOUTME: sync still running. One state, the balance row's note and the button's label, so the three flows read the same.

/** `known` once the balance is read; `loading` while signed in but the first sync hasn't produced it; `locked` before sign-in. */
export type SpendBalanceState = 'known' | 'loading' | 'locked'

/** Where the balance a spend draws on stands: locked first (its atoms are cleared then), else unread (`null`) is loading. */
export function spendBalanceState(unlocked: boolean, balance: bigint | null): SpendBalanceState {
  if (!unlocked) return 'locked'
  return balance === null ? 'loading' : 'known'
}

/** Shown in the balance row instead of a figure — an unknown balance is never shown as 0 (spec G-11). */
export const SPEND_BALANCE_NOTE: Record<Exclude<SpendBalanceState, 'known'>, string> = {
  loading: 'Loading your shielded balance…',
  locked: 'Sign in to see your shielded balance',
}

/**
 * The amount step's main button. Known: Review once the amount passes the step's checks. Loading: held, saying why. Locked:
 * "Sign in to continue" once an amount is typed — it signs in and stays on the step (`signIn`), so the amount is checked
 * against the real balance once it loads.
 */
export function amountStepCta(
  state: SpendBalanceState,
  canReview: boolean,
  hasAmount: boolean,
): { label: string; enabled: boolean; signIn: boolean } {
  switch (state) {
    case 'loading':
      return { label: 'Loading balance…', enabled: false, signIn: false }
    case 'locked':
      return { label: hasAmount ? 'Sign in to continue' : 'Input amount', enabled: hasAmount, signIn: true }
    default:
      return { label: canReview ? 'Review' : 'Input amount', enabled: canReview, signIn: false }
  }
}
