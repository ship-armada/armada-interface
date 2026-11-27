// ABOUTME: Shared amount step for the Shield/Unshield tabbed modal — DepositAmountCard with the direction tabs in its header + a chain picker.
// ABOUTME: Direction-agnostic: the caller (ShieldModal) feeds it the active flow's values; footer gates Review on amount (+ shield's fee floor).

import type { Ref } from 'react'
import { Button, modalStepBodyEnter, modalActionRowEnter } from '@/design'
import { ChainSelect, GasBalanceNotice, SegmentedControl } from '@/components/ui'
import { DepositAmountCard } from '@/components/deposit/DepositAmountCard/DepositAmountCard'
import flowButtonRow from '@/components/flow/flowButtonRow.module.css'
import type { FlowFeeBreakdown } from '@/components/ui/FeeBreakdownTooltip'
import type { DisplayFees } from '@/lib/fees/displayFees'
import { formatUsdcPlain, overMaxAmountMessage, parseUsdcInput, usdcInputErrorMessage } from '@/lib/format'
import { useGasBalanceWarning } from '@/hooks/useGasBalanceWarning'
import { useAmountEntryMode } from '@/hooks/useAmountEntryMode'
import { hasActiveAmount } from '@/utils/amountInput'
import { SPEND_BALANCE_NOTE, amountStepCta, type SpendBalanceState } from '@/components/deposit/spendBalance'
import styles from './ShieldAmountStep.module.css'

export type ShieldTab = 'shield' | 'unshield'

export const SHIELD_TABS = [
  { id: 'shield' as const, label: 'Shield' },
  { id: 'unshield' as const, label: 'Unshield' },
]

interface ShieldAmountStepContentProps {
  tab: ShieldTab
  onTabChange: (tab: ShieldTab) => void
  /** Chain row: the source chain (shield) or destination chain (unshield). */
  chainId: number
  onChainIdChange: (chainId: number) => void
  amountStr: string
  onAmountChange: (next: string) => void
  /** Formatted spendable balance shown on the card's balance row. */
  balance: string
  /** Unshield only: whether the shielded balance is known yet (`deposit/spendBalance`); the Shield tab stays `known`. */
  balanceState?: SpendBalanceState
  /** Not-yet-spendable ("pending") shielded USDC (unshield only). */
  pendingBalance?: string
  /** Shielded USDC on its way back — an in-flight spend's change or an unscanned shield (unshield only, 3B). */
  arrivingBalance?: string
  /** Raw 6-decimal cap the amount input accepts (drives the % pills). */
  maxInput: bigint
  /** Minimum valid amount (shield's relayer-fee floor); 0n for unshield. Drives the inline error. */
  minAmount: bigint
  displayFees: DisplayFees
  flowBreakdown: FlowFeeBreakdown
  feeLoading?: boolean
  /** True while the fee is still being worked out — the shield's relayer-reachability probe (which also
   *  suppresses the premature direct-path ETH gas caption until the path is known, #23), or an unshield
   *  being planned. Shows "Estimating fees…" instead of a figure. */
  feeResolving?: boolean
  /** The fee can't be worked out for this amount (an unshield the planner refuses): the caption shows "—". */
  feeUnavailable?: boolean
  /** True when the relayer covers gas (shield gasless / unshield relayer). Suppresses the gas notice. */
  gaslessMode?: boolean
  /** Chain whose native balance is checked for the direct-submit gas notice. */
  gasChainId: number
  /** The direct shield's estimated gas (wei) — the notice compares the balance to it; null until known (fixed floor). */
  requiredGasWei?: bigint | null
  /** Connected wallet brand, shown beside a shield balance that comes from that wallet. */
  walletProvider?: string
  /** Formatted public USDC on each chain, shown in the network menu. */
  chainBalances?: Readonly<Partial<Record<number, string>>>
  /** Ref onto the amount input so the footer's incomplete-CTA nudge can focus the field. */
  inputRef?: Ref<HTMLInputElement>
  /** One-shot shake on the amount card — the incomplete-CTA nudge (owned by the modal). */
  shaking?: boolean
  /** Clears the shake once its animation ends; wire to `useNudgeShake().onShakeAnimationEnd`. */
  onShakeAnimationEnd?: (event: React.AnimationEvent<HTMLDivElement>) => void
}

export function ShieldAmountStepContent({
  tab,
  onTabChange,
  chainId,
  onChainIdChange,
  amountStr,
  onAmountChange,
  balance,
  balanceState = 'known',
  pendingBalance,
  arrivingBalance,
  maxInput,
  minAmount,
  displayFees,
  flowBreakdown,
  feeLoading = false,
  feeResolving = false,
  feeUnavailable = false,
  gaslessMode = true,
  gasChainId,
  requiredGasWei = null,
  walletProvider,
  chainBalances,
  inputRef,
  shaking = false,
  onShakeAnimationEnd,
}: ShieldAmountStepContentProps) {
  const keypad = useAmountEntryMode() === 'keypad'
  const gasWarning = useGasBalanceWarning(gasChainId, requiredGasWei)
  const showGasNotice = !gaslessMode && gasWarning.show

  const isShield = tab === 'shield'
  const title = isShield ? 'Shield your USDC' : 'Unshield your USDC'
  const amountAriaLabel = isShield ? 'Shield amount' : 'Unshield amount'

  const { value: amount, error: parseError } = parseUsdcInput(amountStr)
  // An unknown balance (locked / first sync) is no limit to check against yet.
  const tooMuch = balanceState === 'known' && amount > maxInput
  const tooSmall = minAmount > 0n && amount > 0n && amount <= minAmount
  const errorMessage =
    usdcInputErrorMessage(parseError) ??
    // Shield takes its fee out of the deposited amount; unshield charges it on top from the shielded balance.
    (tooMuch
      ? overMaxAmountMessage({ verb: isShield ? 'shield' : 'unshield', maxInput, feeOnTop: !isShield })
      : undefined) ??
    (tooSmall
      ? `That's below the relayer fee (${formatUsdcPlain(minAmount)} USDC)`
      : undefined)

  return (
    <div
      className={[styles.contentZone, modalStepBodyEnter, keypad && styles.contentZoneKeypad].filter(Boolean).join(' ')}
      {...(keypad ? { 'data-keypad-step': '' } : {})}
    >
      <DepositAmountCard
        keypad={keypad}
        // The chain row is the shared ChainSelect (matches the Send flow's network selector).
        chainSlot={
          <ChainSelect
            value={chainId}
            onChange={onChainIdChange}
            label="Network"
            layout="inline"
            balances={chainBalances}
          />
        }
        balanceSource={isShield ? 'wallet' : 'armada'}
        walletProvider={isShield ? walletProvider : undefined}
        header={
          keypad ? undefined : (
          <SegmentedControl<ShieldTab>
            size="sm"
            aria-label="Shield or unshield"
            value={tab}
            onChange={onTabChange}
            options={SHIELD_TABS}
          />
          )
        }
        title={keypad ? undefined : title}
        amount={amountStr}
        onAmountChange={onAmountChange}
        balance={balance}
        balanceNote={balanceState === 'known' ? undefined : SPEND_BALANCE_NOTE[balanceState]}
        pendingBalance={pendingBalance}
        arrivingBalance={arrivingBalance}
        displayFees={displayFees}
        flowBreakdown={flowBreakdown}
        feeLoading={feeLoading}
        feeResolving={feeResolving}
        feeUnavailable={feeUnavailable}
        // Only the DIRECT shield path (gasless off) has the user pay ETH network gas. The Unshield
        // tab (relayer-submitted) passes gaslessMode true → no gas caption.
        userPaysNativeGas={!gaslessMode}
        onMax={() => onAmountChange(formatUsdcPlain(maxInput))}
        maxInput={maxInput}
        error={errorMessage}
        amountAriaLabel={amountAriaLabel}
        inputRef={inputRef}
        shaking={shaking}
        onShakeAnimationEnd={onShakeAnimationEnd}
      />
      {showGasNotice ? (
        <GasBalanceNotice
          nativeSymbol={gasWarning.nativeSymbol}
          formattedBalance={gasWarning.formattedBalance}
          formattedNeeded={gasWarning.formattedNeeded}
        />
      ) : null}
    </div>
  )
}

interface ShieldAmountStepFooterProps {
  amountStr: string
  maxInput: bigint
  /** Minimum valid amount (shield's relayer-fee floor); 0n for unshield. */
  minAmount: bigint
  /** Unshield only: whether the shielded balance is known yet (`deposit/spendBalance`). */
  balanceState?: SpendBalanceState
  onCancel: () => void
  onContinue: () => void
  /** Locked (Unshield tab): the button signs in and stays on this step. */
  onSignIn?: () => void
  /** Called when the disabled "Input amount" CTA is tapped — focuses the amount field alongside the shake. */
  onIncompleteContinue?: () => void
}

export function ShieldAmountStepFooter({
  amountStr,
  maxInput,
  minAmount,
  balanceState = 'known',
  onCancel,
  onContinue,
  onSignIn,
  onIncompleteContinue,
}: ShieldAmountStepFooterProps) {
  const keypad = useAmountEntryMode() === 'keypad'
  const { value: amount, error: parseError } = parseUsdcInput(amountStr)
  const tooMuch = balanceState === 'known' && amount > maxInput
  const tooSmall = minAmount > 0n && amount > 0n && amount <= minAmount
  const canReview = hasActiveAmount(amountStr) && !tooMuch && !tooSmall && !parseError
  const cta = amountStepCta(balanceState, canReview, hasActiveAmount(amountStr) && amount > 0n && !parseError)

  return (
    <div className={[flowButtonRow.buttonRow, modalActionRowEnter, keypad && flowButtonRow.buttonRowKeypad].filter(Boolean).join(' ')}>
      {keypad ? null : <Button variant="secondary" size="lg" label="Cancel" showIcon={false} onClick={onCancel} />}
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
