// ABOUTME: Vitest setup — jest-dom matchers, the fake IndexedDB shim, and an inert wagmi config (no WalletConnect boot).
// ABOUTME: Loaded automatically via vitest.config.ts → test.setupFiles. Also polyfills jsdom gaps (matchMedia, ResizeObserver, scrollTo, canvas).

import { vi } from 'vitest'
import '@testing-library/jest-dom'
import 'fake-indexeddb/auto'

// The real wagmi config is RainbowKit's getDefaultConfig, which boots WalletConnect's core on import; it finishes after
// the importing test and logs hundreds of pino lines into the run (#69). No test talks to a wallet through it — wallet
// and RPC calls are mocked at wagmi/actions or above — so every test gets an inert stand-in. config/wagmi.test.ts
// unmocks it to test the real module (with RainbowKit stubbed).
vi.mock('@/config/wagmi', () => ({ wagmiConfig: {} }))

// jsdom implements neither matchMedia nor ResizeObserver; motion-aware components (BalanceCard,
// BalanceScrambleValue, RecentActivityList) read them. Provide inert stubs so they render under test.
if (typeof window !== 'undefined' && typeof window.matchMedia !== 'function') {
  window.matchMedia = (query: string) =>
    ({
      // Report reduced motion under test so motion helpers (useFlowExit exit delay, odometer rolls,
      // step-switch exits) resolve synchronously instead of scheduling real timers — deterministic
      // renders, no waiting on animation windows. Other queries stay non-matching.
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList
}

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
}

// jsdom's window.scrollTo only logs "Not implemented"; useBodyScrollLock calls it to restore the page position when an
// overlay closes. A no-op keeps test output clean.
if (typeof window !== 'undefined') {
  window.scrollTo = (() => {}) as typeof window.scrollTo
}

// jsdom has no canvas: getContext logs "Not implemented" and returns null. DepositAmountCard and SendRecipientStep measure
// text with a 2D context and already fall back without one, so return null quietly.
if (typeof HTMLCanvasElement !== 'undefined') {
  HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext
}
