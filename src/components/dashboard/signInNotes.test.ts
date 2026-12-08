// ABOUTME: Tests for signInNotes — the locked card's button label by connection / signing state, the lock and pay-link lines,
// ABOUTME: and which single line shows under the button when several apply.

import { describe, it, expect } from 'vitest'
import { FIRST_SIGN_IN_NOTE, lockNoteFor, payNoteFor, signInButtonLabel, signInNoteFor } from './signInNotes'

describe('signInButtonLabel', () => {
  it.each([
    ['disconnected', false, 'Connect wallet'],
    ['connected', false, 'Sign in'],
    ['connected', true, 'Waiting for signature…'],
    ['reconnecting', false, 'Reconnecting…'],
  ] as const)('%s, submitting=%s → %s', (connection, submitting, label) => {
    expect(signInButtonLabel(connection, submitting)).toBe(label)
  })
})

describe('lockNoteFor / payNoteFor', () => {
  it('says why the wallet locked', () => {
    expect(lockNoteFor('idle', 15)).toBe('Locked after 15 minutes of inactivity.')
    expect(lockNoteFor('hidden', 15)).toBe('Locked while the tab was in the background.')
    expect(lockNoteFor('manual', 15)).toBe('You locked Armada.')
    expect(lockNoteFor(null, 15)).toBeNull()
  })

  it('names the pending payment — the amount when the link set one', () => {
    const recipient = '0zk1' + 'a'.repeat(60) + 'ab12cd'
    expect(payNoteFor({ recipient, amount: '25' })).toMatch(/^Sign in to pay 25\.00 USDC to 0zk1.+cd$/)
    expect(payNoteFor({ recipient })).toMatch(/^Sign in to pay 0zk1/)
    expect(payNoteFor(null)).toBeNull()
  })
})

describe('signInNoteFor — one line, most pressing first', () => {
  const none = { error: null, submitting: false, firstTimeOnDevice: false, payNote: null, lockNote: null }

  it.each([
    ['a failed sign-in, over everything', { ...none, error: 'Declined', submitting: true, firstTimeOnDevice: true, payNote: 'pay', lockNote: 'lock' }, { text: 'Declined', tone: 'error' }],
    ['the two-signature note while a first sign-in is waiting, over a pay link', { ...none, submitting: true, firstTimeOnDevice: true, payNote: 'pay' }, { text: FIRST_SIGN_IN_NOTE, tone: 'muted' }],
    ['a waiting pay link, over the lock reason', { ...none, payNote: 'pay', lockNote: 'lock', firstTimeOnDevice: true }, { text: 'pay', tone: 'muted' }],
    ['the lock reason, over the first-time note', { ...none, lockNote: 'lock', firstTimeOnDevice: true }, { text: 'lock', tone: 'muted' }],
    ['the first-time note ahead of a first sign-in', { ...none, firstTimeOnDevice: true }, { text: FIRST_SIGN_IN_NOTE, tone: 'muted' }],
    ['nothing when nothing applies', none, null],
  ])('%s', (_name, input, expected) => {
    expect(signInNoteFor(input)).toEqual(expected)
  })
})
