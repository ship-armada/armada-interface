// ABOUTME: Earn amount step — APY intro banner (DepositTooltip) above a chain-less DepositAmountCard whose in-card header holds the Add/Withdraw SegmentedControl.
// ABOUTME: No chain selection; the rate banner (with How it works) shows on both tabs, and a deposit adds its est. yearly yield.

import { useRef, type Ref } from 'react'
import { ChartBarIcon } from '@heroicons/react/24/solid'
import { Button, modalStepBodyEnter, modalActionRowEnter } from '@/design'
import { DepositAmountCard } from '@/components/deposit/DepositAmountCard/DepositAmountCard'
import flowButtonRow from '@/components/flow/flowButtonRow.module.css'
import { DepositTooltip } from '@/components/dashboard/DepositTooltip'
import { GasBalanceNotice, SegmentedControl } from '@/components/ui'
import { useNudgeShake } from '@/hooks/useNudgeShake'
import type { DisplayFees } from '@/lib/fees/displayFees'
import type { FlowFeeBreakdown } from '@/components/ui/FeeBreakdownTooltip'
import { useGasBalanceWarning } from '@/hooks/useGasBalanceWarning'
import { formatUsdcAmount, formatUsdcPlain, overMaxAmountMessage, parseUsdcInput, usdcInputErrorMessage } from '@/lib/format'
import {
  formatApyPercent,
  formatEarnApyHeadline,
  projectedYearlyYield,
  rateToApy,
} from '@/lib/yield'
import { EarnYearlyYield } from './EarnYearlyYield/EarnYearlyYield'
import type { YieldRate } from '@/hooks/useYieldRate'
import { useAmountEntryMode } from '@/hooks/useAmountEntryMode'
import { hasActiveAmount } from '@/utils/amountInput'
import { SPEND_BALANCE_NOTE, amountStepCta, type SpendBalanceState } from '@/components/deposit/spendBalance'
import styles from './EarnInputStep.module.css'

export type EarnTab = 'add' | 'withdraw'

export const EARN_MODE_TABS = [
  { id: 'add' as const, label: 'Add to vault' },
  { id: 'withdraw' as const, label: 'Withdraw' },
] as const

/** Static copy for the APY intro banner (the live rate fills the headline). */
const EARN_APY_BANNER_BODY = "Add USDC to Armada's shielded vault and start earning now."

export interface EarnInputStepProps {
  tab: EarnTab
  onTabChange: (next: EarnTab) => void
  amountStr: string
  onAmountChange: (next: string) => void
  max: bigint
  maxInput: bigint
  /** Not-yet-spendable ("pending") shielded USDC (raw) on the Add tab. Shown as a "· X pending"
   *  suffix; excluded from `max`/Max. Omitted or 0 (e.g. local Anvil / Withdraw tab) → no suffix. */
  pending?: bigint
  /** Shielded USDC on its way back (raw): an in-flight spend's change or an unscanned shield (3B). Shown as a "· X arriving"
   *  suffix; not in `max`/Max until it lands. Omitted or 0 → no suffix. */
  arriving?: bigint
  displayFees: DisplayFees
  flowBreakdown?: FlowFeeBreakdown
  feeLoading?: boolean
  /** The deposit's fee is still being planned: the caption says "Estimating fees…" instead of a figure. */
  feeResolving?: boolean
  /** The deposit can't be planned at this amount: the caption shows the fee as "—". */
  feeUnavailable?: boolean
  gasChainId: number
  /**
   * When true, the relayer pays gas — suppresses the GasBalanceNotice. Both `yield-deposit` and
   * `yield-withdraw` are relayer-submitted (#312's contract-side fee-from-proceeds made the relayer
   * path viable for withdraw too — see EarnModal), so the modal always passes true.
   */
  gaslessMode?: boolean
  rate: YieldRate | null
  /**
   * Optional pre-flight gate reason — set on the Withdraw tab when the withdrawal amount doesn't
   * exceed its own fee (the fee is skimmed from the redeemed proceeds, so a withdrawal below its fee
   * can't cover it). Surfaced inline + disables Review so the user sees the problem before paying for
   * a 20–30s proof that would inevitably revert.
   */
  continueBlockedReason?: string | null
  /** Whether the tab's balance (USDC to add, shares to withdraw) is known yet (`deposit/spendBalance`). */
  balanceState?: SpendBalanceState
  onCancel: () => void
  onContinue: () => void
  /** Locked: the button signs in and stays on this step. */
  onSignIn?: () => void
  /** Ref onto the amount input so the footer's incomplete-CTA nudge can focus the field. */
  inputRef?: Ref<HTMLInputElement>
  /** Called when the disabled "Input amount" CTA is tapped — focuses the amount field alongside the shake. */
  onIncompleteContinue?: () => void
  /** One-shot shake on the amount card — the incomplete-CTA nudge (owned by the modal). */
  shaking?: boolean
  /** Clears the shake once its animation ends; wire to `useNudgeShake().onShakeAnimationEnd`. */
  onShakeAnimationEnd?: (event: React.AnimationEvent<HTMLDivElement>) => void
}

function formatApy(rate: YieldRate | null): string {
  if (!rate) return 'syncing…'
  const apy = rateToApy(rate.apyBps)
  if (apy === 0) return 'unavailable — pool currently pays no yield'
  return `~${formatApyPercent(apy)}`
}

/** Headline for the APY intro banner — driven by the live vault rate, with sync/zero states. */
function apyBannerHeadline(rate: YieldRate | null): string {
  if (!rate) return 'Estimating vault APY…'
  const apy = rateToApy(rate.apyBps)
  if (apy === 0) return 'Vault currently pays no yield'
  return formatEarnApyHeadline(apy)
}

export function EarnInputStepContent({
  tab,
  onTabChange,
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
  rate,
  continueBlockedReason,
  balanceState = 'known',
  inputRef,
  shaking = false,
  onShakeAnimationEnd,
}: Pick<
  EarnInputStepProps,
  | 'tab'
  | 'onTabChange'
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
  | 'rate'
  | 'continueBlockedReason'
  | 'balanceState'
  | 'inputRef'
  | 'shaking'
  | 'onShakeAnimationEnd'
>) {
  const keypad = useAmountEntryMode() === 'keypad'
  const gasWarning = useGasBalanceWarning(gasChainId)
  // Only surface the gas notice when the user actually pays gas themselves. Both yield ops are relayer-mediated
  // (no wallet-submit fallback — #23), so the parent passes `gaslessMode={true}` on both tabs and the notice
  // doesn't show.
  const showGasNotice = !gaslessMode && gasWarning.show
  const { value: amount, error: parseError } = parseUsdcInput(amountStr)
  // An unknown balance (locked / first sync) is no limit to check against yet, nor a fee shortfall.
  const balanceKnown = balanceState === 'known'
  const tooMuch = balanceKnown && amount > maxInput
  const amountError =
    usdcInputErrorMessage(parseError)
    // A vault deposit charges its fee on top; a withdrawal's fee is taken from the redeemed proceeds.
    ?? (tooMuch
      ? overMaxAmountMessage({ verb: tab === 'add' ? 'add' : 'withdraw', maxInput, feeOnTop: tab === 'add' })
      : undefined)
  // Surface the withdraw fee-shortfall pre-flight block through the same amount-field tooltip as the
  // amount errors. An active amount error takes precedence (immediate feedback on what's being typed);
  // once the amount is otherwise valid the standing shortfall shows.
  const fieldError = amountError ?? (balanceKnown ? continueBlockedReason : null) ?? undefined

  const question =
    tab === 'add' ? 'Add USDC to the shielded vault' : 'Withdraw USDC from the shielded vault'
  const yearlyYield =
    tab === 'add' && amount > 0n && !parseError && rate !== null && rate.apyBps > 0n
      ? projectedYearlyYield(amount, rate.apyBps)
      : null

  return (
    <div
      className={[styles.root, modalStepBodyEnter, keypad && styles.rootKeypad].filter(Boolean).join(' ')}
      {...(keypad ? { 'data-keypad-step': '' } : {})}
    >
      {/* APY intro banner — shown on both tabs (mockup). Hidden on the phone keypad, where the tabs move to the header. */}
      {keypad ? null : (
      <DepositTooltip
        stretch
        BadgeIcon={ChartBarIcon}
        badgeBackground="white"
        iconTileTone="purple"
        headline={apyBannerHeadline(rate)}
        ariaLabel={`Estimated yearly yield ${formatApy(rate)}`}
        body={EARN_APY_BANNER_BODY}
        howItWorks
        yieldFeeBps={rate?.yieldFeeBps}
      />
      )}

      <DepositAmountCard
        keypad={keypad}
        // Add/Withdraw mode tabs live inside the card, above the title (mockup headerSlot).
        header={
          keypad ? undefined : (
          <SegmentedControl<EarnTab>
            size="sm"
            aria-label="Earn mode"
            value={tab}
            onChange={onTabChange}
            options={EARN_MODE_TABS}
          />
          )
        }
        // Title lives inside the card; the vault has no chain selection (no chain row).
        title={keypad ? undefined : question}
        balanceSource="armada"
        amount={amountStr}
        onAmountChange={onAmountChange}
        balance={formatUsdcPlain(max)}
        balanceNote={balanceKnown ? undefined : SPEND_BALANCE_NOTE[balanceState]}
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
        error={fieldError}
        amountAriaLabel={tab === 'add' ? 'Shielded vault deposit amount' : 'Shielded vault withdrawal amount'}
        inputRef={inputRef}
        shaking={shaking}
        onShakeAnimationEnd={onShakeAnimationEnd}
        balanceAccessory={
          yearlyYield !== null ? (
            <EarnYearlyYield figure={formatUsdcAmount(yearlyYield)} />
          ) : undefined
        }
      />

      {!keypad && showGasNotice ? (
        <GasBalanceNotice
          nativeSymbol={gasWarning.nativeSymbol}
          formattedBalance={gasWarning.formattedBalance}
        />
      ) : null}

    </div>
  )
}

export function EarnInputStepFooter({
  amountStr,
  maxInput,
  continueBlockedReason,
  balanceState = 'known',
  onCancel,
  onContinue,
  onSignIn,
  onIncompleteContinue,
}: Pick<
  EarnInputStepProps,
  | 'amountStr'
  | 'maxInput'
  | 'continueBlockedReason'
  | 'balanceState'
  | 'onCancel'
  | 'onContinue'
  | 'onSignIn'
  | 'onIncompleteContinue'
>) {
  const keypad = useAmountEntryMode() === 'keypad'
  const { value: amount, error: parseError } = parseUsdcInput(amountStr)
  const tooMuch = amount > maxInput
  // "0." is a valid in-progress input but parses to 0, and a zero-value unshield is rejected by the pool (#112).
  const hasAmount = hasActiveAmount(amountStr) && amount > 0n && !parseError
  const canReview = hasAmount && !tooMuch && !continueBlockedReason
  const cta = amountStepCta(balanceState, canReview, hasAmount)

  return (
    <div className={[flowButtonRow.buttonRow, modalActionRowEnter, keypad && flowButtonRow.buttonRowKeypad].filter(Boolean).join(' ')}>
      {keypad ? null : (
      <Button
        variant="secondary"
        size="lg"
        label="Cancel"
        showIcon={false}
        onClick={onCancel}
      />
      )}
      <Button
        variant="primary"
        size="lg"
        label={cta.label}
        showIcon={false}
        disabled={!cta.enabled}
        onClick={cta.signIn ? onSignIn : onContinue}
        // Tapping the incomplete CTA nudges (shake the amount card) + focuses the field — the modal
        // owns useNudgeShake and folds nudge() into onIncompleteContinue.
        onDisabledClick={() => onIncompleteContinue?.()}
      />
    </div>
  )
}

export function EarnInputStep(props: EarnInputStepProps) {
  // The step is the common parent of the amount card + footer, so it owns the ref + nudge shared
  // between them (the modal renders Content/Footer directly and owns its own; this covers standalone use).
  const amountInputRef = useRef<HTMLInputElement>(null)
  const { shaking, nudge, onShakeAnimationEnd } = useNudgeShake()
  return (
    <>
      <EarnInputStepContent
        {...props}
        inputRef={amountInputRef}
        shaking={shaking}
        onShakeAnimationEnd={onShakeAnimationEnd}
      />
      <EarnInputStepFooter
        {...props}
        onIncompleteContinue={() => {
          nudge()
          amountInputRef.current?.focus()
        }}
      />
    </>
  )
}
