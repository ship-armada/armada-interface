// ABOUTME: DepositReviewSummary — subtle bordered deposit summary table (network / wallet / Armada account — both copyable — / fees) with a "You'll receive" total.
// ABOUTME: Shared by ShieldReviewStep, ShieldCompleteStep and the dashboard's ActivityReceipt; an optional confirmedAt adds a leading "Date and time" row for confirmations.

import { ArmadaLogo } from '@/design'
import { WalletProviderIcon } from '@/components/ui/WalletProviderIcon'
import { CopyableAddress } from '@/components/ui/CopyableAddress'
import { formatTransactionDateTime, formatUsdcAmount } from '@/lib/format'
import { getChainById, getNetworkConfig } from '@/config/network'
import { FeeInfo, shieldFeeParts } from '@/components/tx/FeeInfo'
import { TransactionHashRow } from '@/components/tx/TransactionHashRow'
import { formatNativeGasAmount, type NativeGasEstimate } from '@/lib/fees/displayFees'
import usdcAmount from '@/design/styles/usdcAmount.module.css'
import styles from './DepositReviewSummary.module.css'

const ROW_ICON_PX = 16

export interface DepositReviewSummaryProps {
  fromChainId: number
  amount: bigint
  fee: bigint | null
  netAmount: bigint | null
  /** Connected EVM wallet address — shortened. Review adds a copy icon; a receipt underlines it and copies on click. */
  walletAddress?: string
  /** Connected wallet provider name (wagmi connector) — drives the "From your wallet" brand glyph. */
  walletProvider?: string
  /** Shielded (Armada) destination address — shortened. Review adds a copy icon; a receipt underlines it and copies on click. */
  shieldedAddress?: string
  /** Completion timestamp (ms) — when present, adds a leading "Date and time" row for confirmations. */
  confirmedAt?: number
  /** Source transaction hash. Shown above the fee on a confirmation and on the activity receipt. */
  txHash?: string
  /** Direct-path network-gas estimate (paid in ETH from the user's wallet) — renders a "Network gas"
   *  row under Fees on the REVIEW step only. Omitted on gasless (relayer-covered) shields and on the
   *  confirmation/receipt view (guarded by `confirmedAt`). */
  nativeGas?: NativeGasEstimate | null
  /**
   * Gasless (the relayer submits, its fee inside "Fees") vs direct (the user's wallet submits and pays gas) — says what
   * the "Fees" ⓘ lists. Omitted (unknown) → no ⓘ on "Fees".
   */
  gasless?: boolean
  /** Review's "Est. time" row ("Usually takes ~15 sec", from `lib/tx/eta::estimatedTimeLabel`); omitted elsewhere. */
  estimatedTime?: string
  /** Review's "Wallet prompts" row — what the user's wallet will ask for ("2 signatures, no gas"); omitted elsewhere. */
  walletPrompts?: string
  /** When true, the "You'll receive" total is an estimate (a cross-chain shield's final amount depends
   *  on the CCTP fee set at delivery) — renders with a `≈` and a caption. */
  estimated?: boolean
}

export function DepositReviewSummary({
  fromChainId,
  fee,
  netAmount,
  walletAddress,
  walletProvider,
  shieldedAddress,
  confirmedAt,
  txHash,
  estimated,
  nativeGas,
  gasless,
  estimatedTime,
  walletPrompts,
}: DepositReviewSummaryProps) {
  const fromChain = getChainById(fromChainId)
  const feeValue = fee ?? 0n
  return (
    <div className={styles.summary}>
      <div className={styles.summaryBody}>
        {confirmedAt !== undefined ? (
          <div className={styles.summaryRow}>
            <span className={styles.summaryLabel}>Date and time</span>
            <span className={styles.summaryValue}>{formatTransactionDateTime(confirmedAt)}</span>
          </div>
        ) : null}
        <div className={styles.summaryRow}>
          <span className={styles.summaryLabel}>Network</span>
          <span className={styles.summaryValue}>
            {fromChain?.name ?? `Chain ${fromChainId}`}
          </span>
        </div>
        {walletAddress ? (
          <div className={styles.summaryRow}>
            <span className={styles.summaryLabel}>From your wallet</span>
            <span className={styles.summaryValue}>
              <span className={styles.valueWithIcon}>
                <WalletProviderIcon provider={walletProvider} size={ROW_ICON_PX} />
                <CopyableAddress
                  address={walletAddress}
                  label="Copy wallet address"
                  copiedLabel="Wallet address copied"
                  presentation={confirmedAt !== undefined ? 'link' : 'icon'}
                />
              </span>
            </span>
          </div>
        ) : null}
        {shieldedAddress ? (
          <div className={styles.summaryRow}>
            <span className={styles.summaryLabel}>To Armada</span>
            <span className={styles.summaryValue}>
              <span className={styles.valueWithIcon}>
                <ArmadaLogo variant="mark" markTone="deep" className={styles.armadaIcon} />
                <CopyableAddress
                  address={shieldedAddress}
                  label="Copy Armada address"
                  copiedLabel="Armada address copied"
                  presentation={confirmedAt !== undefined ? 'link' : 'icon'}
                />
              </span>
            </span>
          </div>
        ) : null}
        {walletPrompts ? (
          <div className={styles.summaryRow}>
            <span className={styles.summaryLabel}>Wallet prompts</span>
            <span className={styles.summaryValue}>{walletPrompts}</span>
          </div>
        ) : null}
        {estimatedTime ? (
          <div className={styles.summaryRow}>
            <span className={styles.summaryLabel}>Est. time</span>
            <span className={styles.summaryValue}>{estimatedTime}</span>
          </div>
        ) : null}
        {txHash ? <TransactionHashRow txHash={txHash} /> : null}
        <div className={styles.summaryRow}>
          <span className={styles.summaryLabel}>
            Fees
            {gasless !== undefined ? (
              <FeeInfo parts={shieldFeeParts({ gasless, crossChain: fromChainId !== getNetworkConfig().hub.chainId })} />
            ) : null}
          </span>
          <span className={[styles.summaryValue, usdcAmount.font].join(' ')}>
            {fee === null ? '—' : `${estimated ? '≈ ' : ''}${formatUsdcAmount(feeValue)} USDC`}
          </span>
        </div>
        {/* Direct-path only (relayer down / no wrapper): the network gas the user pays in ETH from
            their own wallet, separate from the inclusive USDC fee above. Hidden on the receipt. */}
        {nativeGas && confirmedAt === undefined ? (
          <div className={styles.summaryRow}>
            <span className={styles.summaryLabel}>
              Network gas
              <FeeInfo parts={['gas']} />
            </span>
            <span className={[styles.summaryValue, usdcAmount.font].join(' ')}>
              {formatNativeGasAmount(nativeGas)}
            </span>
          </div>
        ) : null}
      </div>
      {/* Deposit fees are inclusive: the wallet is charged `amount` and the shielded pool receives
          `amount - fees`. Show that net figure (not a fee-on-top total, which would overstate the charge). */}
      <div className={styles.summaryTotalRow}>
        {/* Past tense once confirmed (confirmedAt is only set on the confirmation step). */}
        <span className={styles.summaryTotalLabel}>
          {confirmedAt !== undefined ? 'You received' : "You'll receive"}
        </span>
        <span className={[styles.summaryTotalValue, usdcAmount.font].join(' ')}>
          {netAmount === null ? '—' : `${estimated ? '≈ ' : ''}${formatUsdcAmount(netAmount)} USDC`}
        </span>
      </div>
      {estimated ? (
        <div className={styles.summaryEstimateNote}>
          Estimate — the final amount depends on the CCTP fee charged at delivery.
        </div>
      ) : null}
    </div>
  )
}
