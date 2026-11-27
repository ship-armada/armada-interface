// ABOUTME: SendModal — the Send flow. Pays USDC privately (0zk → 0zk) or to a public wallet (0x); the recipient address drives which of three kinds runs.
// ABOUTME: Runs with the send variant (withdraw copy only on a confirmation paid to your own wallet). Mounts three useTx hooks (transfer-shielded / unshield-local / unshield-xchain); submitted-kind state locks the subscription for the rest of the flow.

import { estimatedTimeLabel } from '@/lib/tx/eta'
import { useEffect, useRef, useState } from 'react'
import { useAccount } from 'wagmi'
import { useAtom, useAtomValue } from 'jotai'
import { balanceProjectionAtom } from '@/state/balanceProjection'
import { openModalAtom, paymentIntentAtom, repeatIntentAtom } from '@/state/ui'
import { clearPendingPayViaLink } from '@/lib/payViaLink'
import {
  evmAddressAtom,
  shieldedUsdcAtom,
  shieldedUsdcSpendableAtom,
  shieldedWalletAtom,
} from '@/state/wallet'
import { useTx } from '@/hooks/useTx'
import { useMergeNotes } from '@/hooks/useMergeNotes'
import { useContinueWithWallet, useOpenActionModal } from '@/hooks/useOpenActionModal'
import { spendBalanceState } from '@/components/deposit/spendBalance'
import { useAmountEntryMode } from '@/hooks/useAmountEntryMode'
import { useSpendCheck } from '@/hooks/useSpendCheck'
import type { BlockedSpend } from '@/lib/shielded/merge-intent'
import { useRecentRecipients, useSendCountTo } from '@/hooks/useRecentRecipients'
import type { RecentRecipient } from '@/lib/tx/recentRecipients'
import { useFees } from '@/hooks/useFees'
import { useSpendableSyncGate } from '@/hooks/useSpendableSyncGate'
import { useRelayerSubmitBlock } from '@/hooks/useRelayerSubmitBlock'
import { getChainById, getNetworkConfig } from '@/config/network'
import {
  findDeploymentForChain,
  loadDeployments,
  type ResolvedDeployments,
} from '@/config/deployments'
import { parseUsdcInput } from '@/lib/format'
import { cctpFastFeeForAmount, computeFeeBreakdown, userFeeForKind } from '@/lib/relayer'
import { txFiguresAs } from '@/lib/fees/txFigures'
import { isWithdrawToSelf } from '@/components/dashboard/txActivityAdapter'
import { spendDraft } from '@/lib/tx/spendDraft'
import { isShieldedAddress, validateShieldedAddressStrict } from '@/lib/address'
import { deliveryExplorerLink, displayTxHash, txExplorerUrl } from '@/lib/explorer'
import { canRetryTx } from '@/lib/tx/executor'
import { failedBeforeSending, fundsNote, retryActionLabel } from '@/lib/tx/errorCopy'
import { QUOTE_PENDING_REASON, resolveFreshQuote } from '@/lib/tx/submitQuote'
import { trackError } from '@/lib/telemetry'
import { assertSpendableForFeeOnTop } from '@/lib/tx/spendable'
import {
  ProgressStep,
  ErrorStep,
  showsSubmittedTx,
  type FlowStep,
  type FlowVisibleStep,
} from '@/components/flow'
import { FlowShell } from '@/components/flow/FlowShell'
import { useFlowExit } from '@/components/flow/useFlowExit'
import { useNudgeShake } from '@/hooks/useNudgeShake'
import { SendRecipientStep, type SendFlowVariant } from './SendRecipientStep'
import { SendInputStepContent, SendInputStepFooter } from './SendInputStep'
import { ForceOutcomeSelect } from '@/components/debug/ForceOutcomeSelect'
import { devForceOutcomeAtom } from '@/state/debug'
import { useDisplayFees } from '@/hooks/useDisplayFees'
import { useTransferFeePlan } from '@/hooks/useTransferFeePlan'
import { SendReviewStep } from './SendReviewStep'
import { SendCompleteStep } from './SendCompleteStep'
import { RelayerStatusBanner } from '@/components/RelayerStatusBanner'

// The recipient step precedes the shared 3-step overlay flow (input/review/progress/complete/error).
type LocalStep = 'recipient' | FlowStep

type SubmittedKind = 'transfer-shielded' | 'unshield-local' | 'unshield-xchain'

// Address-driven kind selection: a valid shielded (0zk) recipient is an in-pool transfer; any other
// (valid EVM 0x) recipient is an unshield, local when it targets the hub and cross-chain otherwise.
/** Why Review holds a send to your own private address (a payment link can point at it). */
const SELF_SEND_REASON = "That's your own private address — sending to yourself would only pay the fee."

function computeKind(recipient: string, destChainId: number, hubChainId: number): SubmittedKind {
  if (isShieldedAddress(recipient.trim())) return 'transfer-shielded'
  return destChainId === hubChainId ? 'unshield-local' : 'unshield-xchain'
}

export function SendModal() {
  const [openModal, setOpenModal] = useAtom(openModalAtom)
  const [paymentIntent, setPaymentIntent] = useAtom(paymentIntentAtom)
  // "Send again" from a receipt — seeds the amount step (recipient, chain, amount), still editable.
  const [repeatIntent, setRepeatIntent] = useAtom(repeatIntentAtom)
  const sendAgain = repeatIntent?.flow === 'send' ? repeatIntent : null
  const isOpen = openModal === 'payment'
  // Send-only: "unshield to my own wallet" is the Shield/Unshield tabbed modal's Unshield tab
  // (ShieldModal). The `withdraw` variant copy lives on the step components (the Unshield tab and
  // ActivityReceipt use it); this modal always runs as `send`, except the confirmation below.
  const variant: SendFlowVariant = 'send'

  // The user's own shielded (Armada) address — rendered as the review/complete summary's
  // "From your shielded account" row. Optional; the row is omitted when locked/absent.
  const shieldedWallet = useAtomValue(shieldedWalletAtom)
  const openActionModal = useOpenActionModal()

  // Form state
  const hubChainId = getNetworkConfig().hub.chainId
  const connectedEvm = useAtomValue(evmAddressAtom)
  // Connected wallet provider name (wagmi connector) — brands the recipient row glyph when the
  // recipient is the user's own wallet (e.g. withdraw-to-self); mirrors the deposit "From your wallet" row.
  const { connector } = useAccount()
  const [destChainId, setDestChainId] = useState<number>(hubChainId)
  const [recipient, setRecipient] = useState<string>('')
  const [amountStr, setAmountStr] = useState<string>('')

  // Flow state
  const [step, setStep] = useState<LocalStep>('recipient')
  const continueToReview = useContinueWithWallet(() => setStep('review'), isOpen)
  const [errorAtStep, setErrorAtStep] = useState<FlowVisibleStep | undefined>(undefined)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [submittedKind, setSubmittedKind] = useState<SubmittedKind | null>(null)
  // Set when a submit-time fee refetch returned a different fee than the one on Review — the flow
  // stays on Review with the FeeUpdatedBanner so the user re-confirms the new amount. Reset on any
  // amount change (the reviewed fee is recomputed then anyway).
  const [feeChanged, setFeeChanged] = useState(false)

  // Seed the flow synchronously when it opens from a pay-via-link intent, so the modal starts on
  // Review (recipient + amount are both known) rather than flashing the Recipient step. This runs
  // during render (React's "adjust state on an incoming change" pattern) so FlowShell's stepKey is
  // already 'review' on the first paint — no ModalStepSwitch transition. The atom + pending carrier
  // are consumed in an effect below. Amount-less links (and any link while locked) land on the amount step instead.
  const [wasOpen, setWasOpen] = useState(false)
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen)
    if (isOpen && paymentIntent) {
      setRecipient(paymentIntent.recipient)
      if (paymentIntent.amount) {
        setAmountStr(paymentIntent.amount)
        // Locked (Send opened before sign-in): the amount step, whose Review signs in first and then continues.
        setStep(shieldedWallet.status === 'unlocked' ? 'review' : 'input')
      } else {
        setStep('input')
      }
    } else if (isOpen && sendAgain) {
      setRecipient(sendAgain.recipient)
      setDestChainId(sendAgain.destChainId)
      setAmountStr(sendAgain.amount)
      setStep('input')
    }
  }
  // Double-submit guard (P0-7): ref = synchronous gate (state is async), state = button disable.
  const submittingRef = useRef(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  // Shared across the amount step's card + footer (siblings) so tapping the disabled "Input amount"
  // CTA can focus the amount field alongside the shake.
  const amountInputRef = useRef<HTMLInputElement>(null)
  // The nudge shakes the amount CARD (mockup), so the hook lives here — the common parent of the
  // card (Content) + CTA (Footer). Tapping the incomplete CTA fires nudge() + focus.
  const { shaking, nudge, onShakeAnimationEnd } = useNudgeShake()
  const nudgeIncomplete = () => {
    nudge()
    amountInputRef.current?.focus()
  }

  // Source data. `max` (and the fee-on-top guard) draws from SPENDABLE only, so a not-yet-final
  // ("pending") note can't be selected; `pendingUsdc` is display-only (0 on local Anvil).
  const shieldedUsdc = useAtomValue(shieldedUsdcAtom)
  const shieldedUsdcSpendable = useAtomValue(shieldedUsdcSpendableAtom)
  // DEV: debug-only forced outcome (null in production / debug off) — threaded into submit meta.
  const forcedOutcome = useAtomValue(devForceOutcomeAtom)
  const max = shieldedUsdcSpendable ?? 0n
  // Locked or before the first sync the balance is unknown: the amount step says so rather than treating it as 0.
  const balanceState = spendBalanceState(shieldedWallet.status === 'unlocked', shieldedUsdcSpendable)
  const pendingUsdc = (shieldedUsdc ?? 0n) - max
  // On its way back — an in-flight spend's change, an unscanned shield (3B): in the headline already, not spendable yet.
  const arrivingUsdc = useAtomValue(balanceProjectionAtom).usdc
  const { value: amount } = parseUsdcInput(amountStr)
  const { quote, refresh } = useFees()
  // The reviewed fee is recomputed on every amount change, so clear any prior fee-changed flag.
  useEffect(() => { setFeeChanged(false) }, [amountStr])
  // Gate Confirm while the initial shielded-balance sync is incomplete. Every kind spends the
  // user's shielded USDC, so the same gate applies.
  const syncGate = useSpendableSyncGate()
  // Every kind here is relayer-submitted with no wallet fallback (#23), so an unavailable relayer
  // blocks Confirm outright (the banner explains it at the top of the modal).
  const relayerBlock = useRelayerSubmitBlock(isOpen)

  // Deployment manifests — used to validate that the chosen destination chain actually has a
  // deployment present. Otherwise the user could pick a chain that the submit step would throw on.
  const [deployments, setDeployments] = useState<ResolvedDeployments | null>(null)
  useEffect(() => {
    if (!isOpen) return
    let cancelled = false
    void loadDeployments()
      .then(d => { if (!cancelled) setDeployments(d) })
      .catch(err => {
        // Leave `deployments` null — `destHasDeployment` below stays `true` until the manifest
        // is known, so the user can still proceed through the form; the submit step's own
        // error path will surface the real failure if it persists. Telemetry is the only signal
        // we have here, since the user wouldn't otherwise know loadDeployments tried and failed.
        trackError('SendModal.loadDeployments', err, {
          scope: 'send.deployments',
          message: 'failed to load deployment manifests for destination-chain check',
        })
      })
    return () => { cancelled = true }
  }, [isOpen])

  const computedKind: SubmittedKind = computeKind(recipient, destChainId, hubChainId)
  // Private (0zk) recipient → in-pool transfer; otherwise the funds exit to a public wallet.
  const isPrivate = computedKind === 'transfer-shielded'
  const isXchain = computedKind === 'unshield-xchain'

  // A private (0zk) transfer has no destination-chain concept — the deployment check only applies
  // to public unshields to a specific chain.
  const destHasDeployment =
    isPrivate || !deployments
      ? true
      : findDeploymentForChain(deployments, destChainId) !== undefined
  const destDeploymentError = destHasDeployment
    ? undefined
    : 'This destination chain has no deployment manifest. Pick another chain.'

  // Recently-used recipients (from settled history) offered on the recipient step. Selecting one
  // fills the address and restores its destination chain (0zk transfers have none → back to hub).
  const recentAddresses = useRecentRecipients(5)
  // Settled sends already made to the current recipient — Review's "New recipient" callout / "History" row.
  const previousSendCount = useSendCountTo(recipient)
  function handleSelectRecent(item: RecentRecipient) {
    setRecipient(item.address)
    setDestChainId(item.destChainId ?? hubChainId)
  }

  // Three useTx hooks mounted; only one gets a record per flow.
  const txInView = isOpen && showsSubmittedTx(step)
  const txTransfer = useTx({ kind: 'transfer-shielded', inView: txInView })
  const txUnshieldLocal = useTx({ kind: 'unshield-local', inView: txInView })
  const txUnshieldXchain = useTx({ kind: 'unshield-xchain', inView: txInView })

  const activeTx =
    submittedKind === 'transfer-shielded' ? txTransfer
    : submittedKind === 'unshield-local' ? txUnshieldLocal
    : submittedKind === 'unshield-xchain' ? txUnshieldXchain
    : null
  const record = activeTx?.record ?? null
  // A spend blocked by fragmentation offers "Merge notes" on its error screen (a consolidate tx).
  const { remedyFor, openMerge } = useMergeNotes()

  // Quoted fee per (kind, amount, quote):
  //   transfer-shielded → relayer's `transfer` tier from the quote (A4) — the PER-PROOF fee; the
  //                       displayed fee is the planned total below. 0n pre-quote-load
  //   unshield-local    → relayer's `unshield` tier from the quote (A3+); 0n pre-quote-load
  //   unshield-xchain   → relayer's `crossChainUnshield` tier (A5). A separate CCTP fast-fee
  //                       (~2 bps) applies on top — surfaced via `cctpFee` below as its own
  //                       fee line so the user sees both deductions.
  const quotedFee: bigint = userFeeForKind(computedKind, amount, quote)
  // A private (0zk) send is priced by planning it: a wallet of many small notes splits into several
  // proofs, each paying the quoted `transfer` fee, so its real fee can be a multiple of the quote. The
  // plan's total is what review shows, Max leaves room for, and the user approves. Unshields never split.
  const transferPlan = useTransferFeePlan({
    enabled: isOpen && isPrivate && (step === 'input' || step === 'review'),
    recipient,
    amount,
    quote,
    balance: max,
  })
  // A public (0x) send is an unshield, which never splits. It's planned too — on the amount and review
  // steps, like a private send — for the fee its plan charges (the SDK folds small change into the fee
  // when that's what makes it fit) and so a wallet too fragmented for it is offered "Merge notes" before
  // anything is attempted.
  // Nothing is planned until the relayer quote loads: its per-proof fee would read 0, and a plan priced at 0 would
  // show a zero fee (spec G-4).
  const quotePending = quote === null
  // A send to your own 0zk only pays the fee — the Recipient step refuses it, and a payment link that points at it is
  // held at Review (spec PS-7).
  const recipientIsSelf = isPrivate && shieldedWallet.shieldedAddress !== undefined
    && recipient.trim() === shieldedWallet.shieldedAddress
  const publicSpend: BlockedSpend | null =
    isPrivate || quotePending ? null : { kind: computedKind, amount, perProofFee: quotedFee }
  const spendCheck = useSpendCheck({
    enabled: isOpen && !isPrivate && (step === 'input' || step === 'review'),
    spend: publicSpend,
    token: 'usdc',
    balanceKey: `${max}`,
  })
  // The fee the send's plan charges — the private send's (possibly split) plan, or the unshield's. The
  // quote only stands in for the arithmetic below until it's known; the fee itself reads as pending / "—".
  const plannedFee: bigint | null = isPrivate ? transferPlan.fee : spendCheck.fee
  const fee: bigint = plannedFee ?? quotedFee
  const planPending = quotePending || (isPrivate ? transferPlan.pending : spendCheck.pending)
  const planFailed = isPrivate ? transferPlan.error !== null : spendCheck.error !== null
  // CCTP fast-fee — paid out of the destination mint on xchain, not the user's shielded balance.
  // Distinct semantics from `fee` (which is the on-top relayer fee). Zero for non-xchain kinds.
  const cctpFee: bigint = isXchain ? cctpFastFeeForAmount(amount) : 0n
  // Per-kind fee math (recipient gets / user is debited / how much they can type) lives in one
  // shared helper — see `lib/relayer.ts::computeFeeBreakdown`. The xchain branch uses
  // `secondaryFee` to model the CCTP fee being deducted from the recipient mint, separate from
  // the broadcaster fee on top.
  // useDisplayFees normalizes shape (protocolFee + nativeGas) — 0n for these kinds, but
  // routes through DepositAmountCard's tooltip via flowBreakdown below.
  const { fees: displayFees, isLoading: feeLoading } = useDisplayFees(
    computedKind,
    amount,
    isXchain ? destChainId : hubChainId,
    quote,
  )
  const { recipientReceives, totalDeducted, inputMax } = computeFeeBreakdown(
    computedKind,
    amount,
    fee,
    max,
    { secondaryFee: cctpFee, protocolFee: displayFees.protocolFee },
  )
  // Max: the SDK's fee-aware cap — a private send's (it may split) or an unshield's (one proof) — falling
  // back to the one-fee cap until it's known.
  const plannedMax: bigint | null = isPrivate ? transferPlan.maxInput : spendCheck.maxInput
  const sendMax = plannedMax ?? inputMax
  // Why a private send can't be confirmed yet (still pricing, or the planner refused it).
  // A too-fragmented send shows the review's "Too many small notes" callout instead (see onMergeNotes).
  const transferBlockReason = !isPrivate || transferPlan.remedy === 'merge-notes'
    ? null
    : transferPlan.error ?? (transferPlan.pending ? 'Working out the fee for this send…' : null)
  // The spend "Merge notes" should unblock, when the review knows the wallet is too fragmented for it.
  const blockedByFragmentation: BlockedSpend | null =
    isPrivate && transferPlan.remedy === 'merge-notes'
      ? { kind: 'transfer-shielded', amount, recipient, perProofFee: quotedFee }
      : !isPrivate && spendCheck.remedy === 'merge-notes'
        ? publicSpend
        : null
  const flowBreakdown = {
    broadcasterFee: fee,
    cctpFee: isXchain ? cctpFee : undefined,
    // Taken from the amount in transit, not charged on top — listed in the tooltip, not in the FEE caption.
    cctpFeeFromAmount: isXchain,
    recipientReceives,
    totalDeducted,
    recipientLabel: 'Recipient receives',
  }
  // The record this send will submit, built once from the reviewed figures: Review renders it (through
  // txFigures, like every later surface) and submit sends it, so the stored record is what Review showed.
  // The fee is the plan's, so until the plan settles (or when it refuses the amount) there is no draft and
  // no fee to show — the one-proof quote it falls back to would suggest the send fits, then jump.
  const reviewed = plannedFee === null
    ? null
    : spendDraft(computedKind, {
        amount,
        recipient,
        toChainId: destChainId,
        fee: plannedFee,
        perProofFee: quotedFee,
        protocolFee: displayFees.protocolFee,
        cctpFee,
        feeCacheId: quote?.cacheId ?? '',
        broadcasterShieldedAddress: quote?.broadcasterShieldedAddress ?? '',
      })
  const reviewFigures = reviewed ? txFiguresAs(reviewed, 'spend') : null
  // The confirmation screen reports what the send actually charged, from its record (as the Activity
  // receipt does): a split send's fee is one per-proof fee per proof, and the live plan/quote above stop
  // pricing after review.
  const completeReceipt = record ? txFiguresAs(record, 'spend') : null

  // Reset local state on close.
  useEffect(() => {
    if (!isOpen) {
      setStep('recipient')
      setSubmitError(null)
      setErrorAtStep(undefined)
      setAmountStr('')
      setRecipient('')
      setDestChainId(hubChainId)
      setSubmittedKind(null)
    }
  }, [isOpen])

  // Consume the pay-via-link intent once the modal has opened + seeded (the render-time block
  // above applies recipient/amount/step). Clearing the atom + pending carrier here (post-commit)
  // keeps the cross-component write out of render.
  useEffect(() => {
    if (isOpen && paymentIntent) {
      setPaymentIntent(null)
      clearPendingPayViaLink()
    }
  }, [isOpen, paymentIntent, setPaymentIntent])

  // Consume a "Send again" intent the same way, once the render-time block above has seeded from it.
  useEffect(() => {
    if (isOpen && sendAgain) setRepeatIntent(null)
  }, [isOpen, sendAgain, setRepeatIntent])

  // Watch the submitted record for terminal transitions. Dep is `record?.executionState` rather
  // than `record` so artifact patches during xchain polling don't re-fire this needlessly — the
  // body only branches on executionState.
  useEffect(() => {
    if (!record) return
    if (record.executionState === 'completed') setStep('complete')
    else if (record.executionState === 'failed' || record.executionState === 'expired') {
      setStep('error')
      setErrorAtStep('progress')
    }
    // Cancelled while its proof was building (nothing sent): back to Review to adjust or confirm again.
    else if (record.executionState === 'cancelled') setStep('review')
  }, [record?.executionState])

  // Route the close through useFlowExit so FlowShell plays its slide-down before unmounting. The
  // atom stays set (isOpen true) until the animation completes, which keeps the step content frozen.
  const { exiting, requestClose: close } = useFlowExit(() => setOpenModal(null))
  const keypad = useAmountEntryMode() === 'keypad'

  async function handleSubmit() {
    if (submittingRef.current) return
    submittingRef.current = true
    setIsSubmitting(true)
    setSubmitError(null)
    try {
      // null ⇒ submit refused on a follower tab (useTx.submit toasts + persists nothing); stay on review.
      let submittedId: string | null = null
      // Always refetch a fresh cacheId before proof gen (a stale cacheId is the FEE_EXPIRED cause).
      // If the fee moved since Review, don't submit — bounce back with the FeeUpdatedBanner so the
      // user re-confirms the new amount ("what you saw is what you pay").
      const { quote: activeQuote, feeChanged: changed } = await resolveFreshQuote({
        refresh,
        reviewedFee: quotedFee,
        feeOf: (s) => userFeeForKind(computedKind, amount, s),
      })
      if (!activeQuote) {
        throw new Error('Could not fetch a current fee quote — please try again.')
      }
      if (changed) {
        setFeeChanged(true)
        setStep('review')
        return
      }
      const feeCacheId = activeQuote.cacheId
      // The send is re-planned at the fresh quote: the wallet's notes may plan differently than at review
      // (a sync landed) — a different split, or change that can no longer be folded into the fee. A
      // different total means the user hasn't approved it — re-review.
      const perProofFee = userFeeForKind(computedKind, amount, activeQuote)
      const freshFee = isPrivate ? await transferPlan.priceAt(activeQuote) : await spendCheck.priceAt(perProofFee)
      if (reviewed === null || freshFee !== reviewed.meta.broadcasterFeeAmount) {
        await (isPrivate ? transferPlan.invalidate() : spendCheck.invalidate())
        setFeeChanged(true)
        setStep('review')
        return
      }
      // S-M5: re-validate amount + the FRESH relayer fee against the balance before proof gen. All
      // three kinds draw the fee from the shielded balance (fee-on-top) on the relayer path.
      assertSpendableForFeeOnTop({ amount, fee: freshFee, balance: max })
      // What the send submits is the reviewed draft, with the fresh quote's cache id + broadcaster address.
      const fresh = {
        feeCacheId,
        broadcasterShieldedAddress: activeQuote.broadcasterShieldedAddress,
        devForceError: forcedOutcome ?? undefined,
      }
      if (reviewed.kind === 'transfer-shielded') {
        // Strict-validate the user's typed 0zk recipient (bech32m checksum, not just shape) at the
        // funds-committing boundary — a transposed character would otherwise send a private
        // transfer to a valid-shaped but wrong/unspendable address. The recipient step's regex is
        // only a fast pre-filter; this is the authoritative check.
        if (!(await validateShieldedAddressStrict(recipient))) {
          throw new Error(
            'That shielded (0zk) address is not valid — double-check it for typos. Funds sent to a ' +
              'malformed shielded address cannot be recovered.',
          )
        }
        // Same address-shape guard as unshield-local — both paths embed a broadcaster
        // output, so a malformed published address would doom proof gen the same way.
        if (!isShieldedAddress(activeQuote.broadcasterShieldedAddress)) {
          throw new Error(
            'Relayer published an invalid broadcaster address. Refresh and try again; if the ' +
              'problem persists, the relayer may be misconfigured.',
          )
        }
        setSubmittedKind('transfer-shielded')
        submittedId = await txTransfer.submit({ ...reviewed.meta, ...fresh })
      } else if (reviewed.kind === 'unshield-local') {
        // Fail fast if the relayer published a malformed broadcaster address — avoid a 20-30s
        // proof gen that's doomed to surface an opaque SDK throw deep in the pipeline.
        if (!isShieldedAddress(activeQuote.broadcasterShieldedAddress)) {
          throw new Error(
            'Relayer published an invalid broadcaster address. Refresh and try again; if the ' +
              'problem persists, the relayer may be misconfigured.',
          )
        }
        setSubmittedKind('unshield-local')
        // Freeze the broadcaster context with the rest of the submit state — the proof must embed
        // these EXACT values to pass the relayer's verifier.
        submittedId = await txUnshieldLocal.submit({ ...reviewed.meta, ...fresh })
      } else {
        // A5 — relayer-mediated hub burn for cross-chain unshield. Same broadcaster-context shape
        // as unshield-local + transfer-shielded, with the fee sourced from the `crossChainUnshield`
        // tier of the quote. Fail fast on a malformed broadcaster address so 20-30s of proof gen
        // doesn't end in an opaque SDK throw downstream.
        if (!isShieldedAddress(activeQuote.broadcasterShieldedAddress)) {
          throw new Error(
            'Relayer published an invalid broadcaster address. Refresh and try again; if the ' +
              'problem persists, the relayer may be misconfigured.',
          )
        }
        setSubmittedKind('unshield-xchain')
        submittedId = await txUnshieldXchain.submit({ ...reviewed.meta, ...fresh })
      }
      if (submittedId === null) return
      setStep('progress')
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Submit failed.')
      setStep('error')
      setErrorAtStep('review')
    } finally {
      submittingRef.current = false
      setIsSubmitting(false)
    }
  }

  const keypadBack = !keypad
    ? undefined
    : step === 'recipient'
      ? close
      : step === 'input'
        ? () => setStep('recipient')
        : step === 'review'
          ? () => setStep('input')
          : undefined

  if (!isOpen) return null

  // FlowShell renders a 4-segment Steps indicator (Recipient / Amount / Review / Confirm).
  // progress / complete / error all map to the final Confirm segment; the ErrorStep itself owns
  // the retry button + copy.
  const currentStep =
    step === 'recipient' ? 1
    : step === 'input' ? 2
    : step === 'review' ? 3
    : 4
  const status: 'default' | 'confirmed' | 'error' =
    step === 'complete' ? 'confirmed'
    : step === 'error' ? 'error'
    : 'default'
  const flowLabel = 'Send'
  // Destination chain name for the summary's Network row — public (0x) recipients only; a private
  // (0zk) transfer has no destination-chain concept.
  const networkName = isPrivate ? undefined : getChainById(destChainId)?.name
  // Brand the public recipient's glyph only when it's the user's own connected wallet — for an
  // arbitrary recipient we don't know their provider, so the summary shows a generic wallet glyph.
  // Same rule the Activity row and receipt label an unshield by (`isWithdrawToSelf`).
  const recipientIsConnectedWallet = !isPrivate && isWithdrawToSelf(recipient.trim(), connectedEvm)
  const recipientWalletProvider = recipientIsConnectedWallet ? connector?.name : undefined
  // The confirmation screen labels the finished tx the way Activity will: a payment to your own connected wallet is an
  // unshield ("withdraw" copy), anything else a send. Review keeps the Send flow's wording (spec UN-7).
  const completeVariant: SendFlowVariant = recipientIsConnectedWallet ? 'withdraw' : variant

  return (
    <FlowShell
      open={isOpen}
      onClose={close}
      exiting={exiting}
      stepKey={step}
      flowLabel={flowLabel}
      steps={['Recipient', 'Amount', 'Review', 'Confirm']}
      currentStep={currentStep}
      status={status}
      chrome={keypad ? 'simple' : 'default'}
      onBack={keypadBack}
      fill={keypad && step === 'input'}
    >
      <RelayerStatusBanner isOpen={isOpen} crossChain={computedKind === 'unshield-xchain'} />
      {step === 'recipient' && (
        <SendRecipientStep
          variant={variant}
          recipient={recipient}
          onRecipientChange={setRecipient}
          destChainId={destChainId}
          onDestChainIdChange={setDestChainId}
          destDeploymentError={destDeploymentError}
          {...(shieldedWallet.shieldedAddress !== undefined ? { ownShieldedAddress: shieldedWallet.shieldedAddress } : {})}
          recentAddresses={recentAddresses}
          onSelectRecent={handleSelectRecent}
          onCancel={close}
          onContinue={() => setStep('input')}
        />
      )}
      {step === 'input' && (
        <>
          <SendInputStepContent
            variant={variant}
            amountStr={amountStr}
            onAmountChange={setAmountStr}
            max={max}
            maxInput={sendMax}
            balanceState={balanceState}
            pending={pendingUsdc}
            arriving={arrivingUsdc}
            displayFees={displayFees}
            flowBreakdown={flowBreakdown}
            feeLoading={feeLoading || planPending}
            feeResolving={planPending}
            feeUnavailable={planFailed}
            // The user always signs on HUB regardless of kind — `transfer-shielded` runs the
            // proof-bearing tx on hub, `unshield-local` likewise, and `unshield-xchain` signs
            // `atomicCrossChainUnshield` on hub before CCTP delivers on the destination chain.
            gasChainId={hubChainId}
            // SendModal's three kinds are always relayer-submitted (a spend from the user's own
            // wallet would link their EVM address to the shielded activity; #23), so gas is never
            // theirs to pay — the notice stays suppressed.
            gaslessMode={true}
            inputRef={amountInputRef}
            shaking={shaking}
            onShakeAnimationEnd={onShakeAnimationEnd}
          />
          <ForceOutcomeSelect />
          <SendInputStepFooter
            amountStr={amountStr}
            maxInput={sendMax}
            balanceState={balanceState}
            onBack={() => setStep('recipient')}
            onContinue={continueToReview}
            onSignIn={() => openActionModal()}
            onIncompleteContinue={nudgeIncomplete}
          />
        </>
      )}
      {step === 'review' && (
        <SendReviewStep
          // A private send may split into several proofs; the fee plan knows how many once priced.
          estimatedTime={estimatedTimeLabel(computedKind, computedKind === 'transfer-shielded' ? (transferPlan.proofs ?? 1) : 1)}
          variant={variant}
          recipient={recipient}
          armadaAddress={shieldedWallet.shieldedAddress}
          amount={amount}
          fee={reviewFigures?.fee ?? null}
          cctpFee={reviewFigures?.cctpFee ?? null}
          totalDeducted={reviewFigures?.totalDeducted ?? null}
          networkName={networkName}
          recipientWalletProvider={recipientWalletProvider}
          submitBlockedReason={
            (recipientIsSelf ? SELF_SEND_REASON : null)
            ?? syncGate.reason ?? relayerBlock ?? (quotePending ? QUOTE_PENDING_REASON : null) ?? transferBlockReason
            ?? spendCheck.blockReason
          }
          feeUpdated={feeChanged}
          {...(blockedByFragmentation !== null
            ? { onMergeNotes: () => openMerge({ token: 'usdc', blocked: blockedByFragmentation }) }
            : {})}
          onBack={() => setStep('input')}
          isSubmitting={isSubmitting}
          previousSendCount={previousSendCount}
          recipientIsOwnWallet={recipientIsConnectedWallet}
          onConfirm={handleSubmit}
        />
      )}
      {step === 'progress' && <ProgressStep record={record} sendVariant={variant} />}
      {step === 'complete' && completeReceipt && (
        <SendCompleteStep
          variant={completeVariant}
          recipient={recipient}
          armadaAddress={shieldedWallet.shieldedAddress}
          amount={completeReceipt.headline}
          fee={completeReceipt.fee}
          cctpFee={completeReceipt.cctpFee}
          received={completeReceipt.received}
          totalDeducted={completeReceipt.totalDeducted}
          networkName={networkName}
          recipientWalletProvider={recipientWalletProvider}
          confirmedAt={record?.updatedAt ?? Date.now()}
          txHash={displayTxHash(record)}
          // Hub-chain explorer link for the on-chain submission. The destination delivery for
          // xchain is a separate event tracked elsewhere; this is the source-chain action.
          explorerUrl={txExplorerUrl(record?.walletContext.sourceChainId, displayTxHash(record))}
          deliveryLink={record ? deliveryExplorerLink(record) : null}
          onViewExplorer={() => {
            const url = txExplorerUrl(record?.walletContext.sourceChainId, displayTxHash(record))
            if (url) window.open(url, '_blank', 'noopener,noreferrer')
          }}
          onGoToDashboard={close}
        />
      )}
      {step === 'error' && (
        <ErrorStep
          remedy={remedyFor(record)}
          error={record?.artifacts.error ?? null}
          failedBeforeSending={failedBeforeSending(record)}
          fundsNote={fundsNote(record)}
          message={submitError ?? undefined}
          explorerUrl={txExplorerUrl(record?.walletContext.sourceChainId, displayTxHash(record))}
          primaryLabel={
            errorAtStep === 'review'
              ? 'Try again'
              : record != null && canRetryTx(record)
                ? retryActionLabel(record.artifacts.error)
                : 'Start over'
          }
          onRetry={
            errorAtStep === 'review'
              ? () => {
                  setSubmitError(null)
                  setErrorAtStep(undefined)
                  setStep('review')
                }
              : record != null && canRetryTx(record)
                ? () => {
                    // Only advance to the progress step if the executor ACCEPTS the retry (marks the
                    // record `retrying` + re-dispatches). A refused retry (not retryable) must leave
                    // the user on the error step with the honest error + explorer link, not flip to a
                    // stuck spinner — that was the P0-4 no-op bug.
                    setErrorAtStep(undefined)
                    void activeTx?.retry()?.then((accepted) => {
                      if (accepted) setStep('progress')
                    })
                  }
                : () => {
                    // S-M3: build-proof / FEE_EXPIRED / DUPLICATE_TX failures aren't retryable in
                    // place; return to the input step (form state preserved) so the user can start a
                    // fresh transaction instead of clicking a dead "Try again".
                    setSubmitError(null)
                    setErrorAtStep(undefined)
                    setStep('input')
                  }
          }
        />
      )}
    </FlowShell>
  )
}
