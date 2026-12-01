// ABOUTME: TransferReviewSummary — send/withdraw summary table (date / shielded account — copyable — / recipient — revealable in full + copyable — / history / fees) with a fee-on-top "Total deducted" row + a trailing privacy notice.
// ABOUTME: Shares DepositReviewSummary's styling so the two flows stay visually in sync; an optional confirmedAt swaps the notice for a "Date and time" row.

import { useState } from 'react'
import { GlobeAltIcon } from '@heroicons/react/24/outline'
import { ArmadaLogo } from '@/design'
import { WalletProviderIcon } from '@/components/ui/WalletProviderIcon'
import { formatTransactionDateTime, formatUsdcAmount } from '@/lib/format'
import { AddressReveal } from '@/components/ui/AddressReveal'
import { FullAddress } from '@/components/ui/FullAddress'
import { CopyableAddress } from '@/components/ui/CopyableAddress'
import { isShieldedAddress } from '@/lib/address'
import { FeeInfo } from '@/components/tx/FeeInfo'
import { TransactionHashRow } from '@/components/tx/TransactionHashRow'
import usdcAmount from '@/design/styles/usdcAmount.module.css'
import type { SendFlowVariant } from '../SendRecipientStep'
import type { CctpFeeFigure } from '@/lib/fees/txFigures'
// Import the deposit summary's styles directly so the send/withdraw table stays in visual sync with it.
import styles from '../../deposit/DepositReviewSummary/DepositReviewSummary.module.css'

const ROW_ICON_PX = 16

export interface TransferReviewSummaryProps {
  /** Destination address (0zk shielded or 0x public) — its format drives the privacy notice + recipient icon. */
  recipient: string
  /** The user's own shielded (Armada) address — shortened on the "From your shielded account" row when present. */
  armadaAddress?: string
  /** The fee charged on top of the amount — the relayer fee (+ any protocol fee). Rendered as "—" when null (pre-quote-load). */
  fee: bigint | null
  /** A cross-chain unshield's CCTP fee — taken from the amount in transit, so not part of `fee` or the total — and
   *  whether it's still the estimate. Shown on its own row; the Fees row then reads "Relayer fee". */
  cctpFee?: CctpFeeFigure | null
  /** A cross-chain exit's arrival (`lib/fees/txFigures` `received`: amount − protocol fee − Circle's actual fee), once the
   *  actual fee is known — a "Recipient received" row ("You received" on an unshield to your own wallet). Omitted when null. */
  received?: bigint | null
  /** USDC deducted from the user's shielded balance. Fee-on-top, so this is `amount + fee`. Rendered as "—" when null (fee not yet known). */
  totalDeducted: bigint | null
  variant: SendFlowVariant
  /** Destination chain name — rendered on the "Network" row for public (0x) recipients only. */
  networkName?: string
  /**
   * Wallet provider name (wagmi connector) to brand a public (0x) recipient's row glyph. Passed
   * only when the recipient is the user's own connected wallet (e.g. withdraw-to-self) — for an
   * arbitrary recipient it's omitted and a generic wallet glyph is shown instead. Matches the
   * deposit flow's "From your wallet" treatment. Ignored for private (0zk) recipients.
   */
  recipientWalletProvider?: string
  /** Completion timestamp (ms) — when present, adds a leading "Date and time" row and hides the privacy notice. */
  confirmedAt?: number
  /** Source transaction hash. Shown above the fee on a confirmation and on the activity receipt. */
  txHash?: string
  /** The user's history with a known recipient (e.g. "Sent 3 times before") — a "History" row under the recipient.
   *  The review step passes it; a first-time recipient gets a warning callout outside the table instead. */
  recipientHistory?: string
  /** Review's "Est. time" row ("Usually takes ~15 sec", from `lib/tx/eta::estimatedTimeLabel`); omitted elsewhere. */
  estimatedTime?: string
}

// `variant` only names the "received" row (the amount itself lives in the big block above).
export function TransferReviewSummary({
  recipient,
  armadaAddress,
  fee,
  cctpFee = null,
  received = null,
  totalDeducted,
  variant,
  networkName,
  recipientWalletProvider,
  confirmedAt,
  txHash,
  recipientHistory,
  estimatedTime,
}: TransferReviewSummaryProps) {
  // Whether the full recipient address is open (its own full-width block under the To row).
  const [showFullRecipient, setShowFullRecipient] = useState(false)
  // Private (0zk → 0zk) transfers stay inside the shielded pool; anything else exits to a public
  // wallet. Drives the recipient-row icon, whether the network row shows, and the privacy notice.
  const isPrivate = isShieldedAddress(recipient)
  const privacyNotice = isPrivate
    ? { title: 'Shielded transfer.', body: 'You are sending to an Armada address.' }
    : { title: 'Public transfer.', body: 'You are sending to an external address.' }
  return (
    <div className={styles.summary}>
      <div className={styles.summaryBody}>
        {confirmedAt !== undefined ? (
          <div className={styles.summaryRow}>
            <span className={styles.summaryLabel}>Date and time</span>
            <span className={styles.summaryValue}>{formatTransactionDateTime(confirmedAt)}</span>
          </div>
        ) : null}
        {/* Network only applies to a public unshield to a specific chain — a private transfer has
            no destination-chain concept, so the row is omitted. */}
        {!isPrivate && networkName ? (
          <div className={styles.summaryRow}>
            <span className={styles.summaryLabel}>Network</span>
            <span className={styles.summaryValue}>{networkName}</span>
          </div>
        ) : null}
        {armadaAddress ? (
          <div className={styles.summaryRow}>
            <span className={styles.summaryLabel}>From your shielded account</span>
            <span className={styles.summaryValue}>
              <span className={styles.valueWithIcon}>
                <ArmadaLogo variant="mark" markTone="deep" className={styles.armadaIcon} />
                <CopyableAddress
                  address={armadaAddress}
                  label="Copy your address"
                  copiedLabel="Your address copied"
                  presentation={confirmedAt !== undefined ? 'link' : 'icon'}
                />
              </span>
            </span>
          </div>
        ) : null}
        <div className={styles.summaryRow}>
          <span className={styles.summaryLabel}>To recipient</span>
          <span className={styles.summaryValue}>
            <span className={styles.valueWithIcon}>
              {/* A private (0zk) recipient carries the Armada mark; a public wallet address carries
                  a wallet-provider glyph (brand when it's the user's own wallet, else generic) —
                  mirroring the deposit flow's "From your wallet" row. */}
              {isPrivate ? (
                <ArmadaLogo variant="mark" markTone="deep" className={styles.armadaIcon} />
              ) : (
                <WalletProviderIcon provider={recipientWalletProvider} size={ROW_ICON_PX} />
              )}
              {/* Review: tap to see the full address before confirming. A receipt copies it from the underlined address. */}
              {confirmedAt !== undefined ? (
                <CopyableAddress
                  address={recipient}
                  label="Copy recipient address"
                  copiedLabel="Recipient address copied"
                  presentation="link"
                />
              ) : (
                <AddressReveal
                  address={recipient}
                  expanded={showFullRecipient}
                  onToggle={() => setShowFullRecipient((open) => !open)}
                />
              )}
            </span>
          </span>
        </div>
        {/* The full address gets its own full-width row (groups of 4 that wrap), not the one-line value cell. */}
        {showFullRecipient ? <FullAddress address={recipient} /> : null}
        {recipientHistory ? (
          <div className={styles.summaryRow}>
            <span className={styles.summaryLabel}>History</span>
            <span className={styles.summaryValue}>{recipientHistory}</span>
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
            {cctpFee ? 'Relayer fee' : 'Fees'}
            <FeeInfo parts={['relayer']} />
          </span>
          <span className={[styles.summaryValue, usdcAmount.font].join(' ')}>
            {fee === null ? '—' : `${formatUsdcAmount(fee)} USDC`}
          </span>
        </div>
        {/* A cross-chain exit's CCTP fee comes out of the amount in transit (the recipient gets amount − it), so it
            sits on its own row, outside "Total deducted" — which stays amount + the fee charged on top. */}
        {cctpFee ? (
          <div className={styles.summaryRow}>
            <span className={styles.summaryLabel}>
              CCTP fee (from amount)
              <FeeInfo parts={['cctp']} />
            </span>
            <span className={[styles.summaryValue, usdcAmount.font].join(' ')}>
              {`${cctpFee.estimated ? '≈ ' : ''}${formatUsdcAmount(cctpFee.amount)} USDC`}
            </span>
          </div>
        ) : null}
        {received !== null ? (
          <div className={styles.summaryRow}>
            <span className={styles.summaryLabel}>{variant === 'withdraw' ? 'You received' : 'Recipient received'}</span>
            <span className={[styles.summaryValue, usdcAmount.font].join(' ')}>{`${formatUsdcAmount(received)} USDC`}</span>
          </div>
        ) : null}
      </div>
      {/* Send/withdraw fees are fee-on-top: the shielded balance is charged `amount + fee`, so the
          total is the full deduction (not a net "you'll receive" figure like the deposit flow). */}
      <div className={styles.summaryTotalRow}>
        <span className={styles.summaryTotalLabel}>Total deducted</span>
        <span className={[styles.summaryTotalValue, usdcAmount.font].join(' ')}>
          {totalDeducted === null ? '—' : `${formatUsdcAmount(totalDeducted)} USDC`}
        </span>
      </div>
      {/* Privacy notice — shown pre-confirmation only; the confirmation view carries the date row instead. */}
      {confirmedAt === undefined ? (
        <div className={styles.privacyNotice} role="note">
          <span
            className={[
              styles.privacyNoticeIcon,
              isPrivate ? styles.privacyNoticeIconPrivate : styles.privacyNoticeIconPublic,
            ].join(' ')}
            aria-hidden
          >
            {isPrivate ? (
              <ArmadaLogo variant="mark" markTone="deep" className={styles.privacyNoticeMark} />
            ) : (
              <GlobeAltIcon className={styles.privacyNoticeMark} strokeWidth={1.75} />
            )}
          </span>
          <div className={styles.privacyNoticeCopy}>
            <p className={styles.privacyNoticeTitle}>{privacyNotice.title}</p>
            <p className={styles.privacyNoticeBody}>{privacyNotice.body}</p>
          </div>
        </div>
      ) : null}
    </div>
  )
}
