# pages/

Top-level route components. Each is a thin shell that composes header chrome (from `AppLayout`) + page content (from `components/`).

| Page | Route | Purpose |
|---|---|---|
| `Dashboard.tsx` | `/` | Balance overview + action triggers (shield/unshield/yield/pay modals); hosts the "all activity" panel + per-tx receipt overlay. The balance spot is one `BalanceSpot` card whose face follows the wallet: locked → `BalanceCard` with no balance and its Connect wallet / Sign in button (no activity; the deposit tooltip still shows); signed in → `BalanceCard`, whose figure slot holds the first sync's loader (or its failure) until the balance is known (activity waits for it) — the two cross-fading, with the card's height easing |
| `AddressBook.tsx` | `/address-book` | Parked placeholder — linked from nowhere until built (the route still resolves) |
| `Debug.tsx` | `/debug` | Developer panel — contract addresses, per-chain balances, Tx timings (`debug/TxTimings`: p50 / p90 per kind and stage from local history, plus this session's balance-lag and sign-in → balance samples), the tx-notice preview (`debug/TxNoticePreview`: the toast / header-pill style, same preference as Settings, + sample outcome notices). Faucet drip column appears only in local mode (no faucet contracts on Sepolia). |
| `PayViaLinkLanding.tsx` | `/pay-via-link` | Payer's view of a shared payment-request link. Registered **outside** the `<App>` shell (no wallet gate) so an un-onboarded payer can view it. Validates the link (`parsePayViaLinkSearch`), shows the amount ("Any amount" when the request has none)/note/recipient (shortened with a copy button, `ui/CopyableAddress`) + a QR, then "Check this address with the person who sent you this link." (the link could have been altered on the way); "Continue to pay" writes a pending hand-off + navigates to `/`, where `usePayViaLinkIntent` opens the Send flow prefilled. |

## Conventions

- Pages own page-level effects (data fetches that trigger on navigation). They can use hooks freely.
- Pages compose `components/` and `hooks/`. They should be short — most logic belongs in hooks or `lib/`.
- Route registration lives in `src/main.tsx`. Don't add `<BrowserRouter>` or `<Routes>` inside a page.
- Modal flows are NOT pages. They're components inside `components/<feature>/` that open via `openModalAtom`.

## When you add a page

1. Create the `.tsx` file with an ABOUTME header and a named export of the function component (`export function NewPage()`; no default exports).
2. Register the route in `src/main.tsx` (`<Route path="..." element={<NewPage />} />`).
3. The header has no nav (just the logo link home), so a page is reached by URL or by a link you add yourself — e.g. `/debug` is linked from nowhere and `AddressBook` stays parked.
