// ABOUTME: Tests for spendBalance — where a spend's balance stands (locked / loading / known) and the amount step's button
// ABOUTME: for each: Review once the checks pass, held while loading, "Sign in to continue" (signing in) while locked.

import { describe, it, expect } from 'vitest'
import { amountStepCta, spendBalanceState } from './spendBalance'

describe('spendBalanceState', () => {
  it.each([
    [false, null, 'locked'],
    [false, 5n, 'locked'],
    [true, null, 'loading'],
    [true, 0n, 'known'],
    [true, 5n, 'known'],
  ] as const)('unlocked=%s, balance=%s → %s', (unlocked, balance, state) => {
    expect(spendBalanceState(unlocked, balance)).toBe(state)
  })
})

describe('amountStepCta', () => {
  it.each([
    ['known', true, true, { label: 'Review', enabled: true, signIn: false }],
    ['known', false, true, { label: 'Input amount', enabled: false, signIn: false }],
    ['loading', true, true, { label: 'Loading balance…', enabled: false, signIn: false }],
    ['locked', false, true, { label: 'Sign in to continue', enabled: true, signIn: true }],
    ['locked', false, false, { label: 'Input amount', enabled: false, signIn: true }],
  ] as const)('%s, canReview=%s, hasAmount=%s', (state, canReview, hasAmount, cta) => {
    expect(amountStepCta(state, canReview, hasAmount)).toEqual(cta)
  })
})
