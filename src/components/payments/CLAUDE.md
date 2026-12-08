# components/payments/

The **Send** flow — pay someone in USDC, either privately (0zk → 0zk) or to an external EVM
wallet (0x). Opened via `setOpenModal('payment')`; recipient starts empty.

**Send-only.** Unshielding to your OWN wallet is the Shield/Unshield tabbed modal's Unshield tab
(`components/shield/`). SendModal always runs with `variant="send"`; the step components'
`variant="withdraw"` copy is used by the Unshield tab (`SendReviewStep` / `SendCompleteStep`), by
`ActivityReceipt` (through `TransferReviewSummary`), and by SendModal's own confirmation when the 0x
recipient is the connected wallet (spec UN-7).

## Contents

| Component | Purpose |
|---|---|
| `SendModal` | Orchestrator. Owns step + form state. Runs as `variant='send'`; only the Complete step switches to `'withdraw'` copy when the 0x recipient is the connected wallet (`isWithdrawToSelf`, spec UN-7). Three `useTx` hooks mounted (`transfer-shielded` / `unshield-local` / `unshield-xchain`); the submitted one's record drives Progress + Complete. |
| `SendRecipientStep` | First step. Editable recipient (0zk or 0x) that, once valid and no longer focused, turns into its identity — "Shielded address" / "Public address" with the address middle-truncated to fit (the full address in the button's name; a click edits it, Clear empties it) — a destination-chain selector shown **only** for public 0x recipients, and a **recent-recipients list** below the action row. A paste (or the clipboard preview row, whose address is middle-truncated to fill the row) keeps just the one valid address inside the pasted text (`lib/address::extractAddress`; two different addresses → left as pasted); single keystrokes pass through untouched. Continue is gated on a valid address — the wallet's own 0zk is refused (a send to yourself only pays the fee; a payment link that points at it is held at Review). |
| `RecentAddressList` | Presentational "Recent address" list — previously-used recipients as one-tap rows (arrow badge, "Shielded address" / "Public address" by the send's kind, the `ui/AddressText` shortened address, relative time). Data comes from `useRecentRecipients` (derived from settled tx history); a click fills the recipient and restores its destination chain. Empty history renders nothing. Hidden on mobile once a valid address is typed. |
| `SendInputStep` | Amount step. `DepositAmountCard` with **no chain row** (the chain is chosen on the recipient step). The balance row adds "· X pending" (not yet final) and "· X arriving" (a projected change or shield, spec G-12 — in the headline, not in Max yet). Gates Review on the amount only. The fee caption reads "Estimating fees…" until the send's plan (private: the fee plan; public: the unshield's) prices the amount (never the one-proof quote first), and "—" when the planner refuses it (Review's fee and "Total deducted" rows too). |
| `SendReviewStep` | Read-only echo. An "Est. time" row (`lib/tx/eta::estimatedTimeLabel`, a private send counting its planned proofs) — Review only, as on every flow's Review. The headline follows the variant and recipient format ("Review your USDC shielded transfer" for 0zk, "Review your USDC transfer" for 0x, "Review unshielding transfer" for withdraw), as does the confirm label. The summary (`TransferReviewSummary`) adds a Network row for a 0x recipient, a "CCTP fee (from amount)" row cross-chain, and a trailing privacy notice ("Shielded transfer." / "Public transfer."); the high-fee warning (`flow/HighFeeNotice` via `useHighFeeAck`, counting the relayer + CCTP fees) sits under it. The recipient row can be revealed in full + copied (`ui/AddressReveal`; the full address opens as a wrapping block of 4-character groups under the To row, `ui/FullAddress`), and the "From your shielded account" row has a copy button for the sender's own full address (`ui/CopyableAddress`); the user's history with the recipient comes from `useSendCountTo` (local settled history only): a first-time recipient gets a "New recipient" warning callout under the summary (`FirstSendNotice`, styled like `MergeNotesNotice`), and a known one a "History" row under the To row ("Sent N times before" / "(Your connected wallet)"). |
| `FirstSendNotice` | Review's "New recipient" warning callout (warning accent + icon, `role="note"`) for a recipient the user has never sent to. |
| `SendCompleteStep` | Frost-card confirmation; title by variant and recipient (send to 0zk → "USDC shielded transfer confirmed", send to 0x → "USDC sent successfully", withdraw → "USDC unshield confirmed"). |
| `TransferReviewSummary` | The send/withdraw summary table (date when confirmed, network, "From your shielded account", "To recipient" revealable in full, history, est. time, fees, CCTP fee, received) with a fee-on-top "Total deducted" row and, before confirmation, the privacy notice. Shares `DepositReviewSummary`'s styles. Used by `SendReviewStep`, `SendCompleteStep` and `ActivityReceipt`. |

## Step machine

`recipient → input (amount) → review → progress → complete` (or `error`, overlaid on the failed
step). The `FlowShell` Steps bar is a dedicated 4-segment indicator — `['Recipient', 'Amount',
'Review', 'Confirm']` — with `currentStep` mapping `recipient→1, input→2, review→3, else→4`.

## Prefilled entry

- A pay-via-link `paymentIntentAtom` seeds the recipient (+ amount → straight to Review; while locked, the amount step, whose Review signs in first).
- An Activity receipt's "Send again" (`repeatIntentAtom`, `flow: 'send'`) seeds the recipient, destination chain and
  amount and opens on the amount step (still editable; Back shows the recipient step filled in). Both are consumed on open.

## Kind selection (address-driven, no tabs)

```
isShieldedAddress(recipient)  (0zk)         → transfer-shielded
else (valid 0x), destChainId = hub          → unshield-local
else (valid 0x), destChainId = client       → unshield-xchain
```

Recipient validation accepts EITHER a valid shielded (0zk) OR a valid EVM (0x) address. The 0zk
transfer has no destination-chain concept, so the chain selector is hidden for it and the flow
stays on the hub.

A public send and the Unshield tab's withdraw-to-self both produce `unshield-*` records; the record
doesn't store which the user meant. Activity labels an unshield a withdraw ("Unshielded to your
wallet") only when its recipient is the connected wallet (`dashboard/txActivityAdapter::isWithdrawToSelf`),
otherwise a send.

## What's wired now

- All three handlers (`transfer-shielded`, `unshield-local`, `unshield-xchain`) are registered —
  private, external-to-hub, and external-to-client all run end-to-end. Submit-meta shapes + fee
  math (`userFeeForKind`, `cctpFastFeeForAmount`, `computeFeeBreakdown`, `useDisplayFees`) are
  shared across the kinds.
- A private (0zk) send's fee is **planned, not quoted**: a wallet of many small notes splits into
  several proofs, each paying the quoted `transfer` fee. `useTransferFeePlan` prices the send at
  review (total fee, fee-aware Max, Confirm blocked while pricing or when the
  planner refuses). At Confirm the send is re-priced at the fresh quote; a different total bounces
  back to Review with the FeeUpdatedBanner. The record stores the approved total
  (`broadcasterFeeAmount`) and the per-proof fee (`broadcasterFeePerProof`). A public send (an
  unshield) never splits, but its fee is **planned too** (`useSpendCheck`, on the amount and review
  steps): the SDK folds small change into the fee when that's what lets the unshield fit a circuit, so
  it can exceed the quote. It gets the same treatment — "Estimating fees…" / "—" until priced, re-priced
  at Confirm, total + per-proof stored, the build capped at the reviewed total — and its Max comes from
  the SDK too (`wallet.maxUnshieldAmount`: one proof, one tree). An unshield record also
  stores the protocol fee (`protocolFee`) and, cross-chain, the CCTP fee (`cctpFee`, marked `cctpFeeIsEstimate`) shown
  at review. Review renders the draft record it will submit (`lib/tx/spendDraft.ts` — shared with the Unshield tab)
  through `lib/fees/txFigures`, and submit sends that draft; the confirmation screen (and the Unshield tab's) and the
  Activity receipt derive the figures from the stored record through the same function, not the live plan/quote,
  which stop pricing after review and keep refreshing. A cross-chain unshield itemises "Relayer fee" and "CCTP fee
  (from amount)" — the CCTP fee comes out of the amount in transit, so it isn't in "Total deducted" (amount + relayer fee). Once delivery reports Circle's actual fee, the confirmation and
  the receipt add "Recipient received" (amount − that fee; "You received" on an unshield to your own wallet — spec UN-4).
  Until the relayer quote loads there's no fee: "Estimating fees…", Review "—", Confirm held.
- A send blocked because the wallet is too fragmented offers **"Merge notes"** — in Review's
  "Too many small notes" callout (`MergeNotesNotice`, Confirm held) before any attempt (private sends from the fee plan; public sends, which are unshields, from a
  `useSpendCheck` dry run) and on the error step (from the record's
  `remedy: 'merge-notes'`). It opens the `merge` modal (`components/consolidate/`) with the blocked
  send, so the merge preview can say whether one merge unblocks it.

## Folder name

The folder is `payments/` (vs the dashboard's "Send" button label) to align with the
`ModalKind = 'payment'` atom value. There is no withdraw modal kind: `'unshield'` opens the
Shield/Unshield modal on its Unshield tab.
