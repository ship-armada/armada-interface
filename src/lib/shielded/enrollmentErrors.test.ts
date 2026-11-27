// ABOUTME: Tests for normalizeEnrollmentError — the failed-sign-in copy under the locked balance card's button.
// ABOUTME: Covers the circuit-download (SyntaxError), missing-manifest and declined-signature mappings.

import { describe, it, expect } from 'vitest'
import { normalizeEnrollmentError } from './enrollmentErrors'

describe('normalizeEnrollmentError', () => {
  it('maps SyntaxError to artifact download guidance', () => {
    const out = normalizeEnrollmentError(new SyntaxError("Unexpected token ']'"))
    expect(out.message).toMatch(/ZK circuit files/i)
    expect(out.message).not.toMatch(/underlying:/i)
  })

  it('maps missing deployment manifest errors', () => {
    const out = normalizeEnrollmentError(
      new Error('Deployment manifest not found: privacy-pool-hub.json. Run npm run setup'),
    )
    expect(out.message).toMatch(/VITE_NETWORK=sepolia|npm run setup/i)
  })

  it('maps a declined wallet signature to friendly "both signatures" copy (P1-17)', () => {
    const out = normalizeEnrollmentError(Object.assign(new Error('User rejected the request.'), { code: 4001 }))
    expect(out.message).toMatch(/declined/i)
    expect(out.message).toMatch(/both signatures/i)
  })
})
