// ABOUTME: Send/Withdraw amount step — DepositAmountCard (no chain row; chosen on the recipient step) + balance portion menu (+ a gas notice, unused while every kind is relayer-submitted).
// ABOUTME: Recipient + chain live on the preceding recipient step, so this step gates only on the amount.

import { useRef, type Ref } from 'react'
import { Button, modalStepBodyEnter, modalActionRowEnter } from '@/design'
import { DepositAmountCard } from '@/components/deposit/DepositAmountCard/DepositAmountCard'
import flowButtonRow from '@/components/flow/flowButtonRow.module.css'
import { GasBalanceNotice } from '@/components/ui'
import { useNudgeShake } from '@/hooks/useNudgeShake'
import type { DisplayFees } from '@/lib/fees/displayFees'
import type { FlowFeeBreakdown } from '@/components/ui/FeeBreakdownTooltip'
import { useGasBalanceWarning } from '@/hooks/useGasBalanceWarning'
import { formatUsdcPlain, overMaxAmountMessage, parseUsdcInput, usdcInputErrorMessage } from '@/lib/format'
import { useAmountEntryMode } from '@/hooks/useAmountEntryMode'
import { hasActiveAmount } from '@/utils/amountInput'
import type { SendFlowVariant } from './SendRecipientStep'
import styles from './SendInputStep.module.css'

export interface SendInputStepProps {
  variant: SendFlowVariant
  amountStr: string
  onAmountChange: (next: string) => void
  max: bigint
  maxInput: bigint
  /** Not-yet-spendable ("pending") shielded USDC (raw). Shown as a "· X pending" suffix; excluded
   *  from `max`/Max. Omitted or 0 (e.g. local Anvil) → no suffix. */
  pending?: bigint
  /** Shielded USDC on its way back (raw): an in-flight spend's change or an unscanned shield (3B). Shown as a "· X arriving"
   *  suffix; not in `max`/Max until it lands. Omitted or 0 → no suffix. */
  arriving?: bigint
  displayFees: DisplayFees
  flowBreakdown?: FlowFeeBreakdown
  feeLoading?: boolean
  /** The fee is still being worked out (a private send being planned): the caption says so instead of a figure. */
  feeResolving?: boolean
  /** The fee can't be worked out for this amount (the planner refused it): the caption shows "—". */
  feeUnavailable?: boolean
  gasChainId: number
  /**
   * When true, the relayer pays gas — suppresses the GasBalanceNotice. All three SendModal
   * kinds (`transfer-shielded`, `unshield-local`, `unshield-xchain`) are always relayer-submitted
   * (a spend from the user's own wallet would link their EVM address to the shielded activity; #23),
   * so this is always true here.
   */
  gaslessMode?: boolean
  onBack: () => void
  onContinue: () => void
  /** Ref onto the amount input so the footer's incomplete-CTA nudge can focus the field. */
  inputRef?: Ref<HTMLInputElement>
  /** Called when the disabled "Input amount" CTA is tapped — focuses the amount field alongside the shake. */
  onIncompleteContinue?: () => void
  /** One-shot shake on the amount card — the incomplete-CTA nudge (owned by the modal). */
  shaking?: boolean
  /** Clears the shake once its animation ends; wire to `useNudgeShake().onShakeAnimationEnd`. */
  onShakeAnimationEnd?: (event: React.AnimationEvent<HTMLDivElement>) => void
}

export function SendInputStepContent({
  variant,
  amountStr,
  onAmountChange,
  max,
  maxInput,
  pending,
  arriving,
  displayFees,
  flowBreakdown,
  feeLoading = false,
  feeResolving = false,
  feeUnavailable = false,
  gasChainId,
  gaslessMode = true,
  inputRef,
  shaking = false,
  onShakeAnimationEnd,
}: Pick<
  SendInputStepProps,
  | 'variant'
  | 'amountStr'
  | 'onAmountChange'
  | 'max'
  | 'maxInput'
  | 'pending'
  | 'arriving'
  | 'displayFees'
  | 'flowBreakdown'
  | 'feeLoading'
  | 'feeResolving'
  | 'feeUnavailable'
  | 'gasChainId'
  | 'gaslessMode'
  | 'inputRef'
  | 'shaking'
  | 'onShakeAnimationEnd'
>) {
  const keypad = useAmountEntryMode() === 'keypad'
  const { value: amount, error: parseError } = parseUsdcInput(amountStr)
  const gasWarning = useGasBalanceWarning(gasChainId)
  // Only surface the gas notice when the user actually pays gas themselves. All three SendModal
  // kinds are relayer-submitted with no wallet fallback (#23), so SendModal always passes
  // `gaslessMode` true and the notice doesn't show.
  const showGasNotice = !gaslessMode && gasWarning.show
  const tooMuch = amount > maxInput
  // Every Send kind (private transfer, unshield) draws its fee from the same balance as the amount.
  const amountError = usdcInputErrorMessage(parseError)
    ?? (tooMuch ? overMaxAmountMessage({ verb: 'send', maxInput, feeOnTop: true }) : undefined)

  return (
    <div
      className={[styles.sendContent, modalStepBodyEnter, keypad && styles.sendContentKeypad].filter(Boolean).join(' ')}
      {...(keypad ? { 'data-keypad-step': '' } : {})}
    >
      <div className={styles.amountGroup}>
        <DepositAmountCard
          keypad={keypad}
          // Title lives inside the card; the chain is chosen on the recipient step (no chain row here).
          title={keypad ? undefined : 'How much USDC?'}
          balanceSource="armada"
          amount={amountStr}
          onAmountChange={onAmountChange}
          balance={formatUsdcPlain(max)}
          pendingBalance={pending !== undefined && pending > 0n ? formatUsdcPlain(pending) : undefined}
          arrivingBalance={arriving !== undefined && arriving > 0n ? formatUsdcPlain(arriving) : undefined}
          displayFees={displayFees}
          flowBreakdown={flowBreakdown}
          feeLoading={feeLoading}
          feeResolving={feeResolving}
          feeUnavailable={feeUnavailable}
          // maxInput drives the balance portion menu; onMax keeps the exact fee-aware cap.
          maxInput={maxInput}
          balanceRaw={max}
          onMax={() => onAmountChange(formatUsdcPlain(maxInput))}
          error={amountError}
          amountAriaLabel={variant === 'withdraw' ? 'Withdrawal amount' : 'Send amount'}
          inputRef={inputRef}
          shaking={shaking}
          onShakeAnimationEnd={onShakeAnimationEnd}
        />
        {showGasNotice ? (
          <GasBalanceNotice
            nativeSymbol={gasWarning.nativeSymbol}
            formattedBalance={gasWarning.formattedBalance}
          />
        ) : null}
      </div>
    </div>
  )
}

export function SendInputStepFooter({
  amountStr,
  maxInput,
  onBack,
  onContinue,
  onIncompleteContinue,
}: Pick<
  SendInputStepProps,
  'amountStr' | 'maxInput' | 'onBack' | 'onContinue' | 'onIncompleteContinue'
>) {
  const keypad = useAmountEntryMode() === 'keypad'
  const { value: amount, error: parseError } = parseUsdcInput(amountStr)
  const tooMuch = amount > maxInput
  // "0." is a valid in-progress input but parses to 0, and a zero-value unshield is rejected by the pool (#112).
  const canReview = hasActiveAmount(amountStr) && amount > 0n && !tooMuch && !parseError

  return (
    <div className={[flowButtonRow.buttonRow, modalActionRowEnter, keypad && flowButtonRow.buttonRowKeypad].filter(Boolean).join(' ')}>
      {keypad ? null : (
      <Button
        variant="secondary"
        size="lg"
        label="Back"
        showIcon={false}
        onClick={onBack}
      />
      )}
      <Button
        variant="primary"
        size="lg"
        label={canReview ? 'Review' : 'Input amount'}
        showIcon={false}
        disabled={!canReview}
        onClick={onContinue}
        // Tapping the incomplete CTA nudges (shake the amount card) + focuses the field — the modal
        // owns useNudgeShake and folds nudge() into onIncompleteContinue.
        onDisabledClick={() => onIncompleteContinue?.()}
      />
    </div>
  )
}

export function SendInputStep(props: SendInputStepProps) {
  // The step is the common parent of the amount card + footer, so it owns the ref + nudge shared
  // between them (the modals render Content/Footer directly and own their own; this covers standalone use).
  const amountInputRef = useRef<HTMLInputElement>(null)
  const { shaking, nudge, onShakeAnimationEnd } = useNudgeShake()
  return (
    <>
      <SendInputStepContent
        {...props}
        inputRef={amountInputRef}
        shaking={shaking}
        onShakeAnimationEnd={onShakeAnimationEnd}
      />
      <SendInputStepFooter
        {...props}
        onIncompleteContinue={() => {
          nudge()
          amountInputRef.current?.focus()
        }}
      />
    </>
  )
}
