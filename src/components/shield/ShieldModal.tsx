// ABOUTME: ShieldModal — Shield/Unshield tabbed flow. Dumb renderer composing useShieldFlow + useUnshieldFlow.
// ABOUTME: Shield = public → private; Unshield = private → your own EVM wallet (to-chain picker). The typed amount carries across the tab toggle.

import { useEffect, useRef, useState } from 'react'
import { useAtom, useAtomValue } from 'jotai'
import { balanceProjectionAtom } from '@/state/balanceProjection'
import { shieldedUsdcSpendableAtom, shieldedWalletAtom, usdcBalancesAtom } from '@/state/wallet'
import { openModalAtom, repeatIntentAtom } from '@/state/ui'
import { useShieldFlow } from '@/hooks/useShieldFlow'
import { useUnshieldFlow } from '@/hooks/useUnshieldFlow'
import { useContinueWithWallet, useOpenActionModal } from '@/hooks/useOpenActionModal'
import { spendBalanceState } from '@/components/deposit/spendBalance'
import { RELAYER_CHECKING_REASON } from '@/hooks/useRelayerSubmitBlock'
import { QUOTE_PENDING_REASON } from '@/lib/tx/submitQuote'
import { getNetworkConfig } from '@/config/network'
import { formatUsdcAmount, formatUsdcPlain } from '@/lib/format'
import { txFiguresAs } from '@/lib/fees/txFigures'
import { deliveryExplorerLink, displayTxHash, txExplorerUrl } from '@/lib/explorer'
import {
  ProgressStep,
  ErrorStep,
  overlayIndicatorStep,
  overlayIndicatorStatus,
  type FlowStep,
} from '@/components/flow'
import { FlowShell } from '@/components/flow/FlowShell'
import { SegmentedControl } from '@/components/ui'
import { useAmountEntryMode } from '@/hooks/useAmountEntryMode'
import { useFlowExit } from '@/components/flow/useFlowExit'
import { useNudgeShake } from '@/hooks/useNudgeShake'
import { RelayerStatusBanner } from '@/components/RelayerStatusBanner'
import {
  ShieldAmountStepContent,
  ShieldAmountStepFooter,
  SHIELD_TABS,
  type ShieldTab,
} from './ShieldAmountStep'
import { ShieldReviewStep } from './ShieldReviewStep'
import { ShieldWalletStep } from './ShieldWalletStep'
import { ShieldCompleteStep } from './ShieldCompleteStep'
import { SendReviewStep } from '@/components/payments/SendReviewStep'
import { SendCompleteStep } from '@/components/payments/SendCompleteStep'
import { useMergeNotes } from '@/hooks/useMergeNotes'
import { failedBeforeSending, fundsNote, userPaidNetworkFee } from '@/lib/tx/errorCopy'

/** Why Review holds a shield while the fee module's read of its protocol fee hasn't landed. */
const SHIELD_FEE_PENDING_REASON = 'Getting the shield fee…'

// Shield has a dedicated Wallet step (approve/sign); Unshield is relayer-submitted (no wallet sign).
const SHIELD_TAB_STEPS = ['Amount', 'Review', 'Wallet', 'Confirm']
const UNSHIELD_TAB_STEPS = ['Amount', 'Review', 'Confirm']

export function ShieldModal() {
  const [openModal, setOpenModal] = useAtom(openModalAtom)
  const isOpen = openModal === 'shield' || openModal === 'unshield'
  const initialTab: ShieldTab = openModal === 'unshield' ? 'unshield' : 'shield'
  const hubChainId = getNetworkConfig().hub.chainId

  const [tab, setTab] = useState<ShieldTab>(initialTab)
  // Re-sync the tab to the entry point whenever the modal (re)opens.
  const [wasOpen, setWasOpen] = useState(false)
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen)
    if (isOpen) setTab(initialTab)
  }

  const shieldFlow = useShieldFlow(isOpen)
  const unshieldFlow = useUnshieldFlow(isOpen)
  const continueToReview = useContinueWithWallet(() => {
    ;(tab === 'shield' ? shieldFlow : unshieldFlow).onContinueToReview()
  }, isOpen)
  const arrivingUsdc = useAtomValue(balanceProjectionAtom).usdc
  const openActionModal = useOpenActionModal()
  // The Unshield tab spends the shielded balance: locked or before the first sync it's unknown, and the step says so.
  const walletUnlocked = useAtomValue(shieldedWalletAtom).status === 'unlocked'
  const shieldedUsdcSpendable = useAtomValue(shieldedUsdcSpendableAtom)
  const unshieldBalanceState = spendBalanceState(walletUnlocked, shieldedUsdcSpendable)
  const usdcBalances = useAtomValue(usdcBalancesAtom)
  const chainBalanceLabels: Record<number, string> = {}
  for (const [id, raw] of Object.entries(usdcBalances)) {
    if (raw === undefined) continue
    chainBalanceLabels[Number(id)] = formatUsdcAmount(raw, { decimals: 2 })
  }

  // "Shield again" / "Unshield again" from a receipt: seed the tab's chain + amount (still editable), then consume it.
  // The tab itself comes from the modal kind the receipt opened.
  const [repeatIntent, setRepeatIntent] = useAtom(repeatIntentAtom)
  const { setFromChainId, setAmountStr: setShieldAmount } = shieldFlow
  const { setToChainId, setAmountStr: setUnshieldAmount } = unshieldFlow
  useEffect(() => {
    if (!isOpen || !repeatIntent) return
    if (repeatIntent.flow === 'shield') {
      setFromChainId(repeatIntent.fromChainId)
      setShieldAmount(repeatIntent.amount)
    } else if (repeatIntent.flow === 'unshield') {
      setToChainId(repeatIntent.toChainId)
      setUnshieldAmount(repeatIntent.amount)
    } else {
      return
    }
    setRepeatIntent(null)
  }, [isOpen, repeatIntent, setRepeatIntent, setFromChainId, setShieldAmount, setToChainId, setUnshieldAmount])
  const { exiting, requestClose: close } = useFlowExit(() => setOpenModal(null))
  // Shared across the amount step's card + footer (siblings) so tapping the disabled "Input amount"
  // CTA can focus the amount field alongside the shake.
  const amountInputRef = useRef<HTMLInputElement>(null)
  // The nudge shakes the amount CARD (mockup), so the hook lives here — the common parent of the
  // card (Content) + CTA (Footer). Tapping the incomplete CTA fires nudge() + focus.
  const { shaking, nudge, onShakeAnimationEnd } = useNudgeShake()
  // A spend blocked by fragmentation offers "Merge notes" on its error screen (a consolidate tx).
  const { remedyFor } = useMergeNotes()
  const nudgeIncomplete = () => {
    nudge()
    amountInputRef.current?.focus()
  }

  function handleTabChange(next: ShieldTab) {
    if (next === tab) return
    // Carry the typed amount across the toggle (mockup behavior — the amount is shared).
    if (next === 'unshield') unshieldFlow.setAmountStr(shieldFlow.amountStr)
    else shieldFlow.setAmountStr(unshieldFlow.amountStr)
    setTab(next)
  }

  const keypad = useAmountEntryMode() === 'keypad'

  if (!isOpen) return null

  const isShield = tab === 'shield'
  // Common flow surface — both controllers expose these; the divergent bits are read off the
  // specific flow inside each tab branch.
  const active = isShield ? shieldFlow : unshieldFlow
  const step = active.step
  const record = active.record
  const explorerUrl = txExplorerUrl(record?.walletContext.sourceChainId, displayTxHash(record))
  // A cross-chain shield / unshield's destination (CCTP mint) tx — shown under the confirmation summary.
  const deliveryLink = record ? deliveryExplorerLink(record) : null
  // An unshield's confirmation reports what it actually charged, from its record (the live quote keeps
  // refreshing after submit), matching the Activity receipt.
  const unshieldReceipt = !isShield && record ? txFiguresAs(record, 'spend') : null

  // Per-tab step indicator: shield has the extra Wallet segment (4), unshield doesn't (3). The
  // unshield step is always a FlowStep (never 'wallet'), so the shared helpers apply there.
  const steps = isShield ? SHIELD_TAB_STEPS : UNSHIELD_TAB_STEPS
  const currentStep = isShield
    ? step === 'input'
      ? 1
      : step === 'review'
        ? 2
        : step === 'wallet'
          ? 3
          : 4
    : overlayIndicatorStep(step as FlowStep)
  const showKeypadTabs = keypad && (step === 'input' || step === 'review' || step === 'wallet')
  const keypadBack = !keypad
    ? undefined
    : step === 'input'
      ? close
      : step === 'review'
        ? (isShield ? shieldFlow.onBackToInput : unshieldFlow.onBackToInput)
        : undefined
  const status = isShield
    ? step === 'complete'
      ? 'confirmed'
      : step === 'error'
        ? 'error'
        : 'default'
    : overlayIndicatorStatus(step as FlowStep)

  return (
    <FlowShell
      open={isOpen}
      onClose={close}
      exiting={exiting}
      stepKey={step}
      flowLabel={isShield ? 'Shield' : 'Unshield'}
      steps={steps}
      currentStep={currentStep}
      status={status}
      chrome={keypad ? 'simple' : 'default'}
      headerCenter={
        showKeypadTabs ? (
          <SegmentedControl<ShieldTab>
            size="sm"
            aria-label="Shield or unshield"
            value={tab}
            onChange={handleTabChange}
            options={SHIELD_TABS}
          />
        ) : undefined
      }
      onBack={keypadBack}
      fill={keypad && step === 'input'}
    >
      <RelayerStatusBanner
        isOpen={isOpen}
        crossChain={(isShield ? shieldFlow.fromChainId : unshieldFlow.toChainId) !== hubChainId}
        walletFallback={isShield}
        // The availability nudge is a pre-submit decision aid — once past Review the path is
        // committed (esp. direct shield, already signing/broadcasting), so it's just noise. The
        // cross-chain delivery advisory still shows during progress.
        showAvailability={step === 'input' || step === 'review'}
      />
      {step === 'input' && (
        <>
          <ShieldAmountStepContent
            tab={tab}
            onTabChange={handleTabChange}
            chainId={isShield ? shieldFlow.fromChainId : unshieldFlow.toChainId}
            onChainIdChange={isShield ? shieldFlow.setFromChainId : unshieldFlow.setToChainId}
            amountStr={active.amountStr}
            onAmountChange={active.setAmountStr}
            balance={formatUsdcPlain(active.max)}
            balanceState={isShield ? 'known' : unshieldBalanceState}
            pendingBalance={
              !isShield && unshieldFlow.pendingUsdc > 0n
                ? formatUsdcPlain(unshieldFlow.pendingUsdc)
                : undefined
            }
            // On its way back — an in-flight spend's change, an unscanned shield (3B).
            arrivingBalance={!isShield && arrivingUsdc > 0n ? formatUsdcPlain(arrivingUsdc) : undefined}
            maxInput={active.inputMax}
            minAmount={isShield ? shieldFlow.minAmount : 0n}
            displayFees={active.displayFees}
            flowBreakdown={active.flowBreakdown}
            feeLoading={active.feeLoading}
            feeResolving={isShield ? shieldFlow.relayerResolving || shieldFlow.quotePending || shieldFlow.protocolFeePending : unshieldFlow.feeResolving}
            feeUnavailable={!isShield && unshieldFlow.feeUnavailable}
            gaslessMode={isShield ? shieldFlow.useGasless : true}
            gasChainId={isShield ? shieldFlow.fromChainId : hubChainId}
            requiredGasWei={isShield ? (shieldFlow.displayFees.nativeGas?.wei ?? null) : null}
            walletProvider={isShield ? shieldFlow.walletProvider : undefined}
            chainBalances={chainBalanceLabels}
            inputRef={amountInputRef}
            shaking={shaking}
            onShakeAnimationEnd={onShakeAnimationEnd}
          />
          <ShieldAmountStepFooter
            amountStr={active.amountStr}
            maxInput={active.inputMax}
            minAmount={isShield ? shieldFlow.minAmount : 0n}
            balanceState={isShield ? 'known' : unshieldBalanceState}
            onCancel={close}
            onContinue={continueToReview}
            onSignIn={() => openActionModal()}
            onIncompleteContinue={nudgeIncomplete}
          />
        </>
      )}

      {step === 'review' &&
        (isShield ? (
          <ShieldReviewStep
            fromChainId={shieldFlow.fromChainId}
            amount={shieldFlow.amount}
            fee={shieldFlow.reviewFigures?.fee ?? null}
            netAmount={shieldFlow.reviewFigures?.netAmount ?? null}
            walletAddress={shieldFlow.evmAddress}
            walletProvider={shieldFlow.walletProvider}
            shieldedAddress={shieldFlow.shieldedAddress}
            isSubmitting={shieldFlow.isSubmitting}
            duplicateWarning={shieldFlow.duplicateWarning}
            feeUpdated={shieldFlow.feeChanged}
            estimated={shieldFlow.reviewFigures?.estimated ?? false}
            gasless={shieldFlow.useGasless}
            estimatedTime={shieldFlow.estimatedTime}
            walletDeclined={shieldFlow.walletDeclined}
            // Direct path only: the user pays ETH gas from their wallet. Suppressed on the gasless
            // path (relayer covers gas) and while the relayer state is still resolving.
            nativeGas={
              !shieldFlow.useGasless && !shieldFlow.relayerResolving
                ? shieldFlow.displayFees.nativeGas
                : null
            }
            // Hold Confirm only while the relayer state is still resolving (we don't yet know
            // gasless vs direct). Once resolved, the direct path submits from the wallet regardless
            // of relayer availability, so there's no unavailable-block here (unlike spends).
            submitBlockedReason={
              shieldFlow.relayerResolving ? RELAYER_CHECKING_REASON
              : shieldFlow.quotePending ? QUOTE_PENDING_REASON
              : shieldFlow.protocolFeePending ? SHIELD_FEE_PENDING_REASON
              : shieldFlow.gasShortReason
            }
            onBack={shieldFlow.onBackToInput}
            onConfirm={shieldFlow.submit}
          />
        ) : (
          <SendReviewStep
            estimatedTime={unshieldFlow.estimatedTime}
            variant="withdraw"
            recipient={unshieldFlow.recipient}
            armadaAddress={unshieldFlow.shieldedAddress}
            amount={unshieldFlow.amount}
            // "—" until the unshield's plan prices it (the quote would suggest it fits, then jump).
            fee={unshieldFlow.reviewFigures?.fee ?? null}
            cctpFee={unshieldFlow.reviewFigures?.cctpFee ?? null}
            totalDeducted={unshieldFlow.reviewFigures?.totalDeducted ?? null}
            networkName={unshieldFlow.networkName}
            recipientWalletProvider={unshieldFlow.recipientWalletProvider}
            submitBlockedReason={unshieldFlow.submitBlockedReason}
            {...(unshieldFlow.onMergeNotes ? { onMergeNotes: unshieldFlow.onMergeNotes } : {})}
            feeUpdated={unshieldFlow.feeChanged}
            onBack={unshieldFlow.onBackToInput}
            isSubmitting={unshieldFlow.isSubmitting}
            onConfirm={unshieldFlow.submit}
          />
        ))}

      {/* Dedicated wallet step — Shield only (Unshield is relayer-submitted, no wallet sign). */}
      {step === 'wallet' && <ShieldWalletStep steps={shieldFlow.walletSteps} />}

      {step === 'progress' && (
        <ProgressStep record={record} sendVariant={isShield ? undefined : 'withdraw'} />
      )}

      {/* Confirm renders from the record only — the figures every later surface shows. */}
      {step === 'complete' && isShield && shieldFlow.completeReceipt && (
        <ShieldCompleteStep
          fromChainId={shieldFlow.fromChainId}
          amount={shieldFlow.completeReceipt.headline}
          fee={shieldFlow.completeReceipt.fee}
          netAmount={shieldFlow.completeReceipt.netAmount}
          estimated={shieldFlow.completeReceipt.estimated}
          gasless={(shieldFlow.record?.meta as { useGasless?: boolean } | undefined)?.useGasless === true}
          walletAddress={shieldFlow.evmAddress}
          walletProvider={shieldFlow.walletProvider}
          shieldedAddress={shieldFlow.shieldedAddress}
          confirmedAt={record?.updatedAt ?? Date.now()}
          txHash={displayTxHash(record)}
          explorerUrl={explorerUrl}
          deliveryLink={deliveryLink}
          onViewExplorer={() => {
            if (explorerUrl) window.open(explorerUrl, '_blank', 'noopener,noreferrer')
          }}
          onGoToDashboard={close}
        />
      )}
      {step === 'complete' && !isShield && unshieldReceipt && (
        <SendCompleteStep
          variant="withdraw"
          recipient={unshieldFlow.recipient}
          armadaAddress={unshieldFlow.shieldedAddress}
          amount={unshieldReceipt.headline}
          fee={unshieldReceipt.fee}
          cctpFee={unshieldReceipt.cctpFee}
          received={unshieldReceipt.received}
          totalDeducted={unshieldReceipt.totalDeducted}
          networkName={unshieldFlow.networkName}
          recipientWalletProvider={unshieldFlow.recipientWalletProvider}
          confirmedAt={record?.updatedAt ?? Date.now()}
          txHash={displayTxHash(record)}
          explorerUrl={explorerUrl}
          deliveryLink={deliveryLink}
          onViewExplorer={() => {
            if (explorerUrl) window.open(explorerUrl, '_blank', 'noopener,noreferrer')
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
          userPaidNetworkFee={userPaidNetworkFee(record)}
          message={active.submitError ?? undefined}
          explorerUrl={explorerUrl}
          primaryLabel={active.errorPrimaryLabel}
          onRetry={active.onErrorPrimary}
        />
      )}
    </FlowShell>
  )
}
